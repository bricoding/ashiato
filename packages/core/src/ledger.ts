import { agentText } from "./agent-text.js";
import { canonical } from "./content.js";
import type { LedgerEvent } from "./constants.js";
import { effectiveRisk, isRisk, maxRisk } from "./policy.js";
import { redactValues } from "./redact.js";
import type {
  Actor,
  Batch,
  Challenge,
  ChangeRecord,
  ExportOptions,
  ExternalRef,
  Handler,
  HumanDetail,
  HumanKind,
  RecordInput,
  Result,
  RevertAllResult,
  Risk,
  Status,
  Summary,
  Target,
  Verify,
} from "./types.js";

/**
 * A handler step in flight, and the records and batches it depends on. Two locks conflict when
 * they share a record, or when one is a confirm (which makes its batch final) and the other is an
 * undo or an agent change touching that batch.
 */
interface Lock {
  kind: "record" | "revert" | "confirm";
  records: Set<string>;
  batches: Set<string>;
  /** Targets it writes. An undo can't overlap another write to its target: it would put back a stale `before`. */
  targets: Set<string>;
}

export interface LedgerOptions {
  now?: () => number;
  /** Defaults to `crypto.randomUUID()`. Used for record and batch ids. */
  newId?: () => string;
  /**
   * The only way a record can be confirmed. The site checks `proof` against `challenge`,
   * e.g. a WebAuthn assertion verified on its server. Without it, `confirm()` always refuses.
   */
  verify?: Verify;
  /**
   * How long a handler step (`apply`, `revert`) or `verify` may run before the ledger gives up on
   * it and releases its lock. A timed-out undo is refused and the record stays `applied`; a
   * timed-out confirm becomes `failed`; a timed-out agent change throws and stores nothing. The
   * step itself is not cancelled and may still finish on the site, so handlers should use the
   * record id as their idempotency key. Without it, a step that never settles holds its lock.
   */
  stepTimeoutMs?: number;
}

class TimedOut extends Error {
  constructor() {
    super("timed out");
  }
}

const NEEDS_PERSON = "This action needs the person to verify on the site.";
const BUSY = "Another action on this is still running. Try again when it finishes.";
const FINAL = "This batch is final: an action in it was confirmed";
const TOO_LATE = "This can no longer be undone.";
const NOT_NOW = "This can't be undone now.";

/** Statuses an undo cascade can still change, or that are in flight. */
const LIVE: readonly Status[] = ["applied", "reverting", "pending", "confirming", "failed"];

/** Records the person still has to decide on stay in view across batches. */
const CARRIED: readonly Status[] = ["pending", "confirming", "failed"];

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- catch clause values are unknown
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const copy = <T>(v: T): T => structuredClone(v);

// oxlint-disable-next-line anti-slop/no-runtime-typeof -- type guard for untrusted input: typeof is the check
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

// oxlint-disable-next-line anti-slop/no-runtime-typeof -- type guard for untrusted input: typeof is the check
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What `import()` accepts for each risk: the statuses a record of that risk can have. */
const STATUS_FOR: Record<Risk, readonly Status[]> = {
  read: ["done"],
  reversible: ["applied", "reverting", "reverted"],
  irreversible: ["pending", "confirming", "confirmed", "declined", "failed", "expired"],
};

/** `refs` from an allow-list: `kind` and `id` only, both non-empty strings. Throws otherwise. */
function refsOf(refs: ExternalRef[]): ExternalRef[] {
  if (!Array.isArray(refs)) throw new Error("refs must be a list of { kind, id }");

  return refs.map((ref) => {
    const { kind, id }: Partial<ExternalRef> = ref ?? {};

    if (!isText(kind) || !isText(id)) throw new Error("Each of refs needs a non-empty string kind and id");

    return { kind, id };
  });
}

export class Ledger extends EventTarget {
  #records: ChangeRecord[] = [];
  /** Ids of reversible records whose `apply` is still running. Not in `#records` yet. */
  #applying = new Set<string>();
  #locks = new Set<Lock>();
  #handlers = new Map<string, Handler>();
  #challenges = new Map<string, Challenge>();
  #batch: Batch | null = null;
  #seq = 0;
  /**
   * The order changes reached the site: a reversible record's at `record()`, an irreversible one's
   * at its confirm, which can come after later records. Undo goes by this order, not `seq`.
   */
  #landed = new Map<string, number>();
  #lands = 0;
  #now: () => number;
  #newId: () => string;
  #verify: Verify | undefined;
  #timeout: number | undefined;
  #imported = false;

  constructor(opts: LedgerOptions = {}) {
    super();
    this.#now = opts.now ?? Date.now;
    this.#newId = opts.newId ?? (() => crypto.randomUUID());
    this.#verify = opts.verify;
    const t = opts.stepTimeoutMs;

    if (t !== undefined && !(Number.isFinite(t) && t > 0)) throw new Error("stepTimeoutMs must be a positive number");
    this.#timeout = t;
  }

  get batch(): Batch | null {
    return this.#batch && copy(this.#batch);
  }

  /** Declare an action once, with the lowest risk it can have. Registering twice throws. */
  register(action: string, handler: Handler): void {
    if (this.#handlers.has(action)) throw new Error(`Action "${action}" is already registered`);

    if (!isRisk(handler.risk)) throw new Error(`Action "${action}" needs a risk: read, reversible or irreversible`);

    if (handler.risk !== "read" && !handler.apply) throw new Error(`Action "${action}" needs apply()`);

    if (handler.risk === "reversible" && !handler.revert)
      throw new Error(`Action "${action}" is reversible and needs revert()`);

    if (handler.undoForMs !== undefined && !(isTime(handler.undoForMs) && handler.undoForMs >= 0))
      throw new Error(`Action "${action}": undoForMs must be a number of milliseconds, 0 or more`);
    this.#handlers.set(action, Object.freeze({ ...handler }));
  }

  /**
   * Loads stored records (full ones, from `export({ redact: r => r })` or a history store) into a
   * fresh ledger, so the person can undo or decide on them later. Only once, before any record or
   * running batch; register the site's handlers first. Fires no events. Throws, and stores nothing,
   * on an unregistered action, a duplicate id or seq, or a record the policy couldn't have made.
   * A record stored mid-step comes back settled: `reverting` as `applied`, `confirming` as `failed`
   * ("interrupted"). The latest record's batch becomes `batch`, not running, unless
   * `opts.running` says the run was still going when it was stored (a site whose pages load in full
   * carries the run to the next page): then it comes back running, and new records join it. A run
   * that is final (an action in it was confirmed) never comes back running.
   */
  import(records: ChangeRecord[], opts: { running?: boolean } = {}): void {
    if (this.#imported) throw new Error("import() runs once per ledger");

    if (this.#records.length || this.#applying.size || this.#batch?.running)
      throw new Error("import() needs a ledger with no records and no running batch");

    if (!Array.isArray(records)) throw new Error("import() takes a list of records");
    const ids = new Set<string>();
    const seqs = new Set<number>();

    const built = records
      .map((input) => {
        const r = this.#rebuild(input);

        if (ids.has(r.id) || seqs.has(r.seq)) throw new Error(`Duplicate record id or seq "${r.id}"`);
        ids.add(r.id);
        seqs.add(r.seq);

        return r;
      })
      .sort((a, b) => a.seq - b.seq);

    this.#imported = true;

    if (!built.length) return;
    this.#records = built;
    this.#seq = built.at(-1)!.seq;
    // Reversible records landed in seq order; a confirm landed right after the record its
    // confirmedAfterSeq names. One stored without it counts as landing last: an earlier undo on its
    // target stays refused, never writes over it.
    const landsAt = (r: ChangeRecord) => (r.risk === "reversible" ? r.seq : (r.confirmedAfterSeq ?? Infinity) + 0.5);

    for (const r of built
      .filter((o) => o.risk === "reversible" || o.status === "confirmed")
      .sort((a, b) => landsAt(a) - landsAt(b) || a.seq - b.seq))
      this.#landed.set(r.id, ++this.#lands);
    const last = built.at(-1)!;
    const { kind, name, via } = last.actor;
    const running = opts.running === true && !this.#isFinal(last.batch);
    this.#batch = { id: last.batch, intent: last.intent, actor: { kind, name, via }, running };
  }

  /** One stored record, checked and rebuilt from the same allow-list as `record()`. */
  #rebuild(input: ChangeRecord): ChangeRecord {
    const src = (input ?? {}) as Partial<ChangeRecord>;

    const bad = (why: string): never => {
      throw new Error(`Cannot import record "${String(src.id)}": ${why}`);
    };

    if (!isText(src.id) || !isText(src.batch) || !isText(src.action)) bad("needs id, batch and action");

    if (!(Number.isInteger(src.seq) && src.seq! > 0)) bad("needs a positive integer seq");
    const handler = this.#handlers.get(src.action!) ?? bad(`no handler registered for "${src.action}"`);

    if (!isRisk(src.risk)) bad("unknown risk");

    if (maxRisk(handler.risk, src.risk) !== src.risk) bad(`its risk is lower than the "${src.action}" action's`);

    if (src.risk === "reversible" && (src.before === undefined || !handler.revert))
      bad("a reversible record needs before and a revert()");

    if (!STATUS_FOR[src.risk!].includes(src.status as Status))
      bad(`a ${src.risk} record can't be ${String(src.status)}`);

    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- validating an imported record of unknown origin
    if (!isText(src.summary) || !isText(src.target?.id) || typeof src.target?.label !== "string")
      bad("needs a summary and a target");

    if (
      !src.actor ||
      (src.actor.kind !== "agent" && src.actor.kind !== "person") ||
      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- validating an imported record of unknown origin
      typeof src.actor.name !== "string" ||
      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- validating an imported record of unknown origin
      typeof src.actor.via !== "string"
    )
      bad("needs an actor");

    if (!isTime(src.at)) bad("needs at");

    for (const k of ["expiresAt", "reversibleUntil"] as const)
      if (src[k] !== undefined && !isTime(src[k])) bad(`${k} must be a time`);

    if (
      src.confirmedAfterSeq !== undefined &&
      (src.status !== "confirmed" || !Number.isInteger(src.confirmedAfterSeq) || src.confirmedAfterSeq < 1)
    )
      bad("confirmedAfterSeq must be a positive integer seq, on a confirmed record");

    for (const k of ["revertedBy", "declinedBy"] as const)
      if (src[k] !== undefined && src[k] !== "person" && src[k] !== "cascade") bad(`unknown ${k}`);
    const { kind, name, via, operator } = src.actor!;

    // Interrupted steps settle: an undo may be retried (handlers are idempotent by id); a confirm is retried with a new challenge.
    const status: Status =
      src.status === "reverting" ? "applied" : src.status === "confirming" ? "failed" : src.status!;

    // The site's undoForMs applies as in record(): the earlier of the stored limit and at + undoForMs.
    const limits = [
      src.reversibleUntil,
      handler.undoForMs === undefined ? undefined : src.at! + handler.undoForMs,
    ].filter(isTime);

    const reversibleUntil = src.risk === "reversible" && limits.length ? Math.min(...limits) : undefined;

    const r: ChangeRecord = copy({
      id: src.id!,
      batch: src.batch!,
      seq: src.seq!,
      actor: { kind, name, via, operator },
      intent: String(src.intent ?? ""),
      action: src.action!,
      target: { id: src.target!.id, label: src.target!.label },
      before: src.before,
      after: src.after,
      risk: src.risk!,
      summary: src.summary!,
      beforeText: src.beforeText,
      afterText: src.afterText,
      flag: src.flag && { reason: String(src.flag.reason) },
      expiresAt: src.expiresAt,
      reversibleUntil,
      confirmedAfterSeq: src.confirmedAfterSeq,
      refs: src.refs === undefined ? undefined : refsOf(src.refs),
      status,
      reviewed: src.reviewed === true,
      at: src.at!,
      revertedBy: src.revertedBy,
      declinedBy: src.declinedBy,
      error: src.status === "confirming" ? "interrupted" : src.error,
    } satisfies ChangeRecord);

    if (r.actor.operator === undefined) delete r.actor.operator;

    for (const k of Object.keys(r) as (keyof ChangeRecord)[]) if (r[k] === undefined) delete r[k];

    return r;
  }

  /** Starts a run. A run still in progress is ended first. */
  startBatch(intent: string, actor: Actor): Batch {
    if (this.#batch?.running) this.endBatch();
    const { kind, name, via } = actor;
    this.#batch = { id: this.#newId(), intent, actor: { kind, name, via }, running: true };
    this.#emit("batchstart", this.#batch);

    return copy(this.#batch);
  }

  endBatch(): void {
    if (!this.#batch?.running) return;
    this.#batch.running = false;
    this.#emit("batchend", this.#batch);
  }

  /**
   * Turns an agent action into a record. Reversible actions are applied now; irreversible ones
   * are held as pending. Throws (and stores nothing) if the action is unknown or `apply` fails.
   */
  async record(input: RecordInput): Promise<ChangeRecord> {
    const batch = this.#batch;

    if (!batch?.running) throw new Error("startBatch() before record()");

    if (this.#isFinal(batch.id))
      throw new Error("This run is final: an action in it was confirmed. startBatch() for a new run.");
    const handler = this.#handlers.get(input.action);

    if (!handler) throw new Error(`No handler registered for "${input.action}"`);

    if (input.risk !== undefined && !isRisk(input.risk)) throw new Error(`Unknown risk "${String(input.risk)}"`);

    if (input.reversibleUntil !== undefined && !isTime(input.reversibleUntil))
      throw new Error("reversibleUntil must be a time in milliseconds");

    const raised = maxRisk(handler.risk, input.risk);
    let risk: Risk = effectiveRisk({ risk: raised, before: input.before });

    if (risk === "reversible" && !handler.revert) risk = "irreversible";
    const apply = handler.apply;

    if (risk !== "read" && !apply) throw new Error(`Action "${input.action}" has no apply() for a ${risk} call`);

    const text = handler.describe
      ? handler.describe(copy(input))
      : { summary: input.summary, beforeText: input.beforeText, afterText: input.afterText };

    if (!text.summary) throw new Error(`Action "${input.action}" needs a summary`);

    const refs = input.refs === undefined ? undefined : refsOf(input.refs);
    const id = this.#newId();

    if (this.#applying.has(id) || this.#records.some((r) => r.id === id))
      throw new Error(`Duplicate record id "${id}"`);
    const at = this.#now();

    // The earlier of the call's limit and the site's: a call can shorten the time, never extend it.
    const limits = [input.reversibleUntil, handler.undoForMs === undefined ? undefined : at + handler.undoForMs].filter(
      isTime,
    );

    const reversibleUntil = risk === "reversible" && limits.length ? Math.min(...limits) : undefined;

    // Built from an allow-list: unknown input keys never reach the record.
    const r: ChangeRecord = copy({
      id,
      batch: batch.id,
      seq: ++this.#seq,
      actor: batch.actor,
      intent: batch.intent,
      action: input.action,
      target: { id: input.target.id, label: input.target.label },
      before: input.before,
      after: input.after,
      risk,
      summary: text.summary,
      beforeText: text.beforeText,
      afterText: text.afterText,
      flag: input.flag && { reason: input.flag.reason },
      expiresAt: input.expiresAt,
      reversibleUntil,
      refs,
      status: risk === "read" ? "done" : risk === "reversible" ? "applied" : "pending",
      reviewed: false,
      at,
    } satisfies ChangeRecord);

    for (const k of Object.keys(r) as (keyof ChangeRecord)[]) if (r[k] === undefined) delete r[k];

    if (risk === "reversible") {
      const lock = this.#lock("record", [r]);

      if (!lock)
        throw new Error(
          this.#undoing(r.target.id)
            ? `The person is undoing a change to ${r.target.label}. Try again when it finishes.`
            : "The person is confirming an action in this run. Wait for it to finish.",
        );
      this.#applying.add(id);

      try {
        await this.#step(() => apply!(copy(r)));
      } finally {
        this.#applying.delete(id);
        this.#unlock(lock);
      }
    }

    this.#insert(r);

    if (risk === "reversible") this.#landed.set(r.id, ++this.#lands);
    this.#emit("change", r);

    return copy(r);
  }

  async revert(id: string): Promise<Result> {
    const found = this.#find(id, "revert", ["applied"]);

    if (!found.ok) return found;
    const r = found.record;

    if (this.#pastUndo(r)) return { ok: false, reason: TOO_LATE };
    const handler = this.#handlers.get(r.action)!;
    // The cascade covers the records that exist now; anything recorded during the undo comes after it.
    const cascade = this.#cascade(r, handler);
    // Batches it could revert in: its own, and those of applied records the cascade reaches.
    const batches = [r, ...cascade.filter((o) => o.status === "applied")].map((o) => o.batch);
    const lock = this.#lock("revert", [r, ...cascade], batches);

    if (!lock) return { ok: false, reason: BUSY };
    // Without a current or canRevert the undo starts synchronously, as it always has. The lock covers
    // the target, so no other write to it lands while they run.
    const refused =
      this.#laterChange(r, cascade) ??
      (handler.current || handler.canRevert ? await this.#siteCheck(r, handler) : null);

    if (refused !== null) {
      this.#unlock(lock);

      return { ok: false, reason: refused };
    }

    this.#set(r, "reverting");

    try {
      await this.#step(() => handler.revert!(copy(r)));
    } catch (e) {
      this.#unlock(lock);
      this.#set(r, "applied");

      return { ok: false, reason: `Undo failed: ${message(e)}` };
    }

    this.#unlock(lock);
    this.#settleUndo(r, cascade);

    return this.#human({ kind: "revert", record: r });
  }

  /**
   * The person's "Undo all": reverts the applied records of one batch (default: the latest), newest
   * first, under one lock that covers what each single undo would. Cascades apply as for `revert`;
   * a record a cascade already reverted is skipped. Stops at the first failed undo, which stays
   * `applied`; what it already reverted stays reverted. Refused while the batch is running, when it
   * is final, or when there is nothing to undo. Fires one `human` event (`revert-all`) at the end
   * if it reverted anything.
   */
  async revertAll(opts: { batch?: string } = {}): Promise<RevertAllResult> {
    this.#sweep();
    const batch = opts.batch ?? this.#batch?.id;
    const refuse = (reason: string): RevertAllResult => ({ ok: false, reason, reverted: 0 });

    if (batch === undefined) return refuse("Nothing to undo");

    if (this.#batch?.id === batch && this.#batch.running)
      return refuse("The agent is still working on this run. Try again when it finishes.");

    if (this.#isFinal(batch)) return refuse(FINAL);

    const steps = this.#records
      .filter((r) => r.batch === batch && r.status === "applied")
      .reverse()
      .map((r) => ({ r, handler: this.#handlers.get(r.action)!, cascade: [] as ChangeRecord[] }));

    if (!steps.length) return refuse("Nothing to undo");

    for (const s of steps) s.cascade = this.#cascade(s.r, s.handler);
    const records = steps.flatMap((s) => [s.r, ...s.cascade]);
    const batches = records.filter((o) => o.status === "applied").map((o) => o.batch);
    const lock = this.#lock("revert", records, batches);

    if (!lock) return { ok: false, reason: BUSY, reverted: 0 };

    const reverted: ChangeRecord[] = [];
    let failed: { record: ChangeRecord; reason: string } | undefined;

    for (const { r, handler, cascade } of steps) {
      if (r.status !== "applied") continue; // reverted by an earlier record's cascade
      // Newer records of this batch are already undone; a later batch's change on the same target stops it.
      const refused = this.#pastUndo(r)
        ? TOO_LATE
        : (this.#laterChange(r, cascade) ??
          (handler.current || handler.canRevert ? await this.#siteCheck(r, handler) : null));

      if (refused !== null) {
        failed = { record: r, reason: refused };
        break;
      }

      this.#set(r, "reverting");

      try {
        await this.#step(() => handler.revert!(copy(r)));
      } catch (e) {
        this.#set(r, "applied");
        failed = { record: r, reason: `Undo failed: ${message(e)}` };
        break;
      }

      reverted.push(...this.#settleUndo(r, cascade).filter((o) => o.status === "reverted"));
    }

    this.#unlock(lock);

    if (reverted.length) this.#human({ kind: "revert-all", batch, records: reverted, ...(failed && { failed }) });

    return failed
      ? { ok: false, reason: failed.reason, reverted: reverted.length }
      : { ok: true, reverted: reverted.length };
  }

  /** Past `reversibleUntil`: the time the site allows for undoing it is over. */
  #pastUndo(r: ChangeRecord): boolean {
    return r.reversibleUntil !== undefined && this.#now() > r.reversibleUntil;
  }

  /**
   * Why `r` can't be undone yet because of a later change to its target, or null. An undo puts back
   * `r.before`, which would write over a change that reached the site after `r` and still stands:
   * a later applied record, or a confirm that landed after `r` (even one recorded before it). A
   * confirm in flight counts too. Records this undo's own cascade reverts (later applied ones, for
   * a `creates` action) don't count.
   */
  #laterChange(r: ChangeRecord, cascade: ChangeRecord[]): string | null {
    const settled = new Set(cascade.flatMap((o) => (o.status === "applied" && !this.#isFinal(o.batch) ? [o.id] : [])));
    const mine = this.#landed.get(r.id) ?? 0;

    const later = this.#records.find(
      (o) =>
        o !== r &&
        o.target.id === r.target.id &&
        !settled.has(o.id) &&
        (o.status === "confirming" ||
          ((o.status === "applied" || o.status === "reverting" || o.status === "confirmed") &&
            (this.#landed.get(o.id) ?? 0) > mine)),
    );

    if (!later) return null;

    if (later.status === "reverting" || later.status === "confirming") return BUSY;
    const label = later.target.label;

    if (later.status === "confirmed" || this.#isFinal(later.batch) || this.#pastUndo(later))
      return `${label} was changed again later, and that change can't be undone.`;

    return `${label} was changed again later. Undo that change first.`;
  }

  /** The site's two checks, `current` then `canRevert`, under the caller's lock. Callers await it only when the handler has one. */
  async #siteCheck(r: ChangeRecord, handler: Handler): Promise<string | null> {
    return (await this.#liveValue(r, handler)) ?? (await this.#canRevert(r, handler));
  }

  /** Refuses when the target's live value (`current`) is no longer the record's `after`. */
  async #liveValue(r: ChangeRecord, handler: Handler): Promise<string | null> {
    if (!handler.current) return null;

    try {
      const live = await this.#step(() => handler.current!(copy(r)));

      return canonical(live) === canonical(r.after)
        ? null
        : `${r.target.label} has changed since. Undo would overwrite that change, so it was left as it is.`;
    } catch (e) {
      return `Undo refused: ${message(e)}`;
    }
  }

  /** Asks the site's `canRevert`, under the caller's lock. Null lets the undo run; otherwise the reason it can't. */
  async #canRevert(r: ChangeRecord, handler: Handler): Promise<string | null> {
    if (!handler.canRevert) return null;

    try {
      const answer = await this.#step(() => handler.canRevert!(copy(r)));

      if (answer === true) return null;

      return isText(answer) ? answer : NOT_NOW;
    } catch (e) {
      return `Undo refused: ${message(e)}`;
    }
  }

  /** Marks `r` reverted by the person and applies its cascade. All state first, then events. Returns what changed. */
  #settleUndo(r: ChangeRecord, cascade: ChangeRecord[]): ChangeRecord[] {
    r.status = "reverted";
    r.revertedBy = "person";
    const changed = [r];

    for (const o of cascade) {
      if (o.status === "applied" && !this.#isFinal(o.batch)) {
        o.status = "reverted";
        o.revertedBy = "cascade";
        changed.push(o);
      } else if (o.status === "pending" || o.status === "failed") {
        o.status = "declined";
        o.declinedBy = "cascade";
        this.#challenges.delete(o.id);
        changed.push(o);
      }
    }

    for (const c of changed) this.#emit("change", c);

    return changed;
  }

  /** The person looked at a flagged change and kept it. */
  keep(id: string): Result {
    const found = this.#find(id, "keep", ["applied"]);

    if (!found.ok) return found;
    const r = found.record;

    if (!r.flag) return { ok: false, reason: "Cannot keep a record that is not flagged" };

    if (r.reviewed) return { ok: false, reason: "Already kept" };
    r.reviewed = true;
    this.#emit("change", r);

    return this.#human({ kind: "keep", record: r });
  }

  /** Issue the single-use challenge the person's verification step must answer. */
  challenge(id: string): { ok: true; challenge: Challenge } | { ok: false; reason: string } {
    const found = this.#find(id, "confirm", ["pending", "failed"]);

    if (!found.ok) return found;
    const r = found.record;

    const challenge: Challenge = {
      recordId: r.id,
      nonce: crypto.randomUUID(),
      content: canonical({ action: r.action, target: r.target, after: r.after }),
      ...(r.expiresAt !== undefined && { expiresAt: r.expiresAt }),
    };

    this.#challenges.set(r.id, challenge);

    return { ok: true, challenge: copy(challenge) };
  }

  /**
   * The only path to `confirmed`. Needs a challenge from `challenge(id)` and a `proof` that the
   * site's `verify` accepts. The challenge is used up either way. Confirming ends the batch.
   */
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- exported API (frozen): the proof is opaque to the ledger and checked by the site's `verify`
  async confirm(id: string, proof: unknown): Promise<Result> {
    const verify = this.#verify;

    if (!verify) return { ok: false, reason: "No verifier configured: this ledger cannot confirm." };

    if (!this.#records.some((o) => o.id === id)) return { ok: false, reason: "No such record" };
    const challenge = this.#challenges.get(id);
    this.#challenges.delete(id);

    if (!challenge) return { ok: false, reason: NEEDS_PERSON };
    const found = this.#find(id, "confirm", ["pending", "failed"]);

    if (!found.ok) return found;
    const r = found.record;

    const lock = this.#lock("confirm", [r]);

    if (!lock) return { ok: false, reason: BUSY };
    const before = r.status;
    this.#set(r, "confirming");
    let verified = false;
    let timedOut = false;

    try {
      verified = (await this.#step(() => verify({ record: copy(r), challenge: copy(challenge), proof }))) === true;
    } catch (e) {
      verified = false;
      timedOut = e instanceof TimedOut;
    }

    if (!verified) {
      this.#unlock(lock);
      this.#set(r, before);

      return { ok: false, reason: timedOut ? "Verification timed out. Try again." : NEEDS_PERSON };
    }

    if (this.#expired(r)) {
      this.#unlock(lock);
      this.#set(r, "expired");

      return { ok: false, reason: "This action expired before it was confirmed." };
    }

    try {
      await this.#step(() => this.#handlers.get(r.action)!.apply!(copy(r)));
    } catch (e) {
      return this.#failConfirm(r, lock, e);
    }

    this.#unlock(lock);
    r.status = "confirmed";
    r.confirmedAfterSeq = Math.max(...this.#records.map((o) => o.seq));
    this.#landed.set(r.id, ++this.#lands);
    delete r.error;
    this.#emit("change", r);
    const result = this.#human({ kind: "confirm", record: r });

    if (this.#batch?.id === r.batch) this.endBatch();

    return result;
  }

  decline(id: string): Result {
    const found = this.#find(id, "decline", ["pending", "failed"]);

    if (!found.ok) return found;
    const r = found.record;
    r.declinedBy = "person";
    this.#challenges.delete(id);
    this.#set(r, "declined");

    return this.#human({ kind: "decline", record: r });
  }

  get(id: string): ChangeRecord | undefined {
    const r = this.#records.find((o) => o.id === id);

    return r && copy(r);
  }

  /** The latest batch, plus anything from earlier batches the person still has to decide on. In record order. */
  current(): ChangeRecord[] {
    return this.#inView().map(copy);
  }

  summary(): Summary {
    const c = this.#inView();
    const count = (status: Status) => c.filter((r) => r.status === status).length;

    return {
      applied: count("applied"),
      reverted: count("reverted"),
      flagged: c.filter((r) => r.flag && !r.reviewed && (r.status === "applied" || r.status === "pending")).length,
      reads: c.filter((r) => r.risk === "read").length,
      pending: count("pending") + count("confirming"),
      confirmed: count("confirmed"),
      declined: count("declined"),
      failed: count("failed"),
      expired: count("expired"),
      total: c.filter((r) => r.risk === "reversible").length,
      final: this.#batch ? this.#isFinal(this.#batch.id) : false,
    };
  }

  toAgentText(): string {
    return agentText(this.summary());
  }

  /** For storage, MCP Apps and the harness. Redacts by default. Event details are not redacted: adapters must use this. */
  export(opts: ExportOptions = {}): ChangeRecord[] {
    const redact = opts.redact ?? redactValues;
    const records = opts.batch ? this.#records.filter((r) => r.batch === opts.batch) : this.#inView();

    return records.map((r) => redact(copy(r)));
  }

  /** Which target the agent is working on now, for ashi-mark. */
  setActive(target: Target | null): void {
    this.#emit("active", target);
  }

  #inView(): ChangeRecord[] {
    this.#sweep();
    const latest = this.#batch?.id;

    return this.#records.filter((r) => r.batch === latest || CARRIED.includes(r.status));
  }

  /** Refusal checks, in order: unknown id, final batch (revert only), status. */
  #find(
    id: string,
    verb: Exclude<HumanKind, "revert-all">,
    allowed: readonly Status[],
  ): { ok: true; record: ChangeRecord } | { ok: false; reason: string } {
    this.#sweep();
    const r = this.#records.find((o) => o.id === id);

    if (!r) return { ok: false, reason: "No such record" };

    if (verb === "revert" && this.#isFinal(r.batch)) return { ok: false, reason: FINAL };

    if (!allowed.includes(r.status)) return { ok: false, reason: `Cannot ${verb} a record that is ${r.status}` };

    return { ok: true, record: r };
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- catch clause values are unknown
  #failConfirm(r: ChangeRecord, lock: Lock, e: unknown): Result {
    this.#unlock(lock);
    r.error = message(e);
    this.#set(r, "failed");

    return { ok: false, reason: `The action failed: ${r.error}` };
  }

  /** Runs a handler or verify step, giving up after `stepTimeoutMs` if set. */
  async #step<T>(fn: () => T | PromiseLike<T>): Promise<T> {
    const run = (async () => fn())();
    const ms = this.#timeout;

    if (ms === undefined) return run;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimedOut()), ms);
    });

    try {
      return await Promise.race([run, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The later records an undo's cascade could still change. One applied in a final batch is out of
   * reach: #laterChange refuses the undo before it runs.
   */
  #cascade(r: ChangeRecord, handler: Handler): ChangeRecord[] {
    if (!handler.creates) return [];

    return this.#records.filter((o) => o.seq > r.seq && o.target.id === r.target.id && LIVE.includes(o.status));
  }

  /** Takes a lock on these records and batches, or returns null if a running step conflicts. */
  #lock(kind: Lock["kind"], records: ChangeRecord[], batches = records.map((o) => o.batch)): Lock | null {
    const lock: Lock = {
      kind,
      records: new Set(records.map((o) => o.id)),
      batches: new Set(batches),
      targets: new Set(records.map((o) => o.target.id)),
    };

    const finalizes = (a: Lock, b: Lock) =>
      a.kind === "confirm" && b.kind !== "confirm" && [...a.batches].some((x) => b.batches.has(x));

    for (const other of this.#locks) {
      const undoTarget =
        (lock.kind === "revert" || other.kind === "revert") && [...lock.targets].some((t) => other.targets.has(t));

      if (
        [...lock.records].some((id) => other.records.has(id)) ||
        finalizes(lock, other) ||
        finalizes(other, lock) ||
        undoTarget
      )
        return null;
    }

    this.#locks.add(lock);

    return lock;
  }

  #undoing(target: string): boolean {
    return [...this.#locks].some((o) => o.kind === "revert" && o.targets.has(target));
  }

  #unlock(lock: Lock): void {
    this.#locks.delete(lock);
  }

  #isFinal(batch: string): boolean {
    return this.#records.some((o) => o.batch === batch && o.status === "confirmed");
  }

  #expired(r: ChangeRecord): boolean {
    return r.expiresAt !== undefined && this.#now() > r.expiresAt;
  }

  /** Pending or failed records past `expiresAt` become `expired`. */
  #sweep(): void {
    for (const r of this.#records) {
      if ((r.status === "pending" || r.status === "failed") && this.#expired(r)) {
        this.#challenges.delete(r.id);
        this.#set(r, "expired");
      }
    }
  }

  #insert(r: ChangeRecord): void {
    const i = this.#records.findIndex((o) => o.seq > r.seq);

    if (i === -1) this.#records.push(r);
    else this.#records.splice(i, 0, r);
  }

  #set(r: ChangeRecord, status: Status): void {
    r.status = status;
    this.#emit("change", r);
  }

  #human(detail: HumanDetail): Result {
    this.#emit("human", detail);

    return { ok: true };
  }

  #emit<T>(type: LedgerEvent, detail: T): void {
    this.dispatchEvent(new CustomEvent(type, { detail: copy(detail) }));
  }
}
