import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { Ledger } from "../src/index.js";
import type { ChangeRecord, HumanDetail, Result, RevertAllResult, Status } from "../src/index.js";
import { agent, seq } from "./helpers.js";
import { ACTIONS, IN_PROGRESS, Model, SLOW_MS, TERMINAL, TRANSITIONS, UNDECIDED, allowed, decide } from "./model.js";
import type { ActionName, From, Op, Outcome, Script, StepOutcome, VerifyMode } from "./model.js";

// Seeds are random on every run, so each `pnpm test` explores new sequences. A failure prints its
// seed: replay it with FC_SEED=<seed>. RUNS raises the overlapping run count; STATS=1 (with
// --silent=false) prints the rarest transitions, for tuning the generators.
if (process.env.FC_SEED) fc.configureGlobal({ seed: Number(process.env.FC_SEED) });

const BUSY = "Another action on this is still running. Try again when it finishes.";
const STEP_TIMEOUT_MS = 1;
const LIVE: readonly Status[] = ["applied", "reverting", "pending", "confirming", "failed"];
const STANDS: readonly Status[] = ["applied", "reverting", "confirmed"];
const hang = () => new Promise<never>(() => {});

const TARGETS = [
  { id: "eggs", label: "Eggs" },
  { id: "milk", label: "Milk" },
  { id: "order", label: "Order" },
];

/** Which transitions a property's runs took, and in how many runs, so it can show it covered the machine. */
class Coverage {
  runs = new Map<string, number>();
  add(edges: Set<string>) {
    for (const e of edges) this.runs.set(e, (this.runs.get(e) ?? 0) + 1);
  }
  check() {
    if (process.env.STATS) console.log(JSON.stringify([...this.runs].sort((a, b) => a[1] - b[1]).slice(0, 5)));
    expect([...this.runs.keys()].sort()).toEqual(TRANSITIONS.map((t) => `${t.from} → ${t.to}`).sort());
  }
}

type Ev = { type: string; id?: string; status?: Status; record?: ChangeRecord };

type UndoScope = { scope: Set<string>; batches: Set<string>; liveAtStart: Set<string> };

/**
 * Runs generated ops against a real Ledger and checks every invariant as it goes. With a
 * scheduler, ops overlap and handler steps finish in an order fast-check picks; without one,
 * each op finishes before the next starts.
 */
class Run {
  ledger: Ledger;
  ids: string[] = [];
  clock = 1000;
  problems: string[] = [];
  results: { kind: string; ok: boolean }[] = [];
  /** Refusals because another step was running. Calls made one at a time must never see one. */
  busy = 0;
  took = new Set<string>();
  human: string[] = [];
  batches: string[] = [];
  /** Records the last finished revertAll reverted, as it reported. */
  lastRevertAll = 0;
  /**
   * One map per revertAll in flight, oldest first: the undo scope of each record it will revert,
   * worked out when the call started, because its one lock covers what existed then.
   */
  #pres: Map<string, UndoScope>[] = [];
  #pending: Promise<unknown>[] = [];
  #capture: Ev[] | null = null;
  #status = new Map<string, Status>();
  #reviewed = new Map<string, boolean>();
  #enteredConfirming = new Map<string, From>();
  #batchOf = new Map<string, string>();
  #info = new Map<string, { seq: number; target: string; action: string }>();
  /**
   * Undos in flight, from `reverting` until they settle: the records their cascade can still change,
   * the batches they could revert in, and which records were applied in a batch not yet final.
   */
  #undos = new Map<string, UndoScope>();
  #final = new Set<string>();
  /** `gen` moves on when the ledger gives up on a step (stepTimeoutMs): a late finish is abandoned. */
  #applies = new Map<string, { running: number; ok: number; calls: number; gen: number }>();
  #attempts = new Map<string, number>();
  /** Proof objects only the person can make, and the nonce each one answers. */
  #tokens = new Map<object, string>();
  #issued = new Map<string, Set<string>>();
  #verifyLog: { recordId: string; nonce: string; proof: unknown; accepted: boolean }[] = [];
  /**
   * The site's value for each target, as its handlers leave it: `apply` writes the record's `after`,
   * `revert` puts back its `before` (the value when the call was made). Starts as "start".
   */
  values = new Map<string, string>();
  #writes = 0;
  /** Steps running on the site now, per target: an undo never overlaps another write to its target. */
  #writing: { id: string; target: string; kind: "apply" | "revert" }[] = [];
  /** The record whose apply step started last, so a record() that times out can drop it from #writing. */
  #lastApply: string | undefined;
  /** The order changes reached the site, as the events show it: applied at record(), or confirmed. */
  #landed = new Map<string, number>();

  #newId = seq("r");

  constructor(
    readonly script: Script,
    readonly s?: fc.Scheduler,
  ) {
    this.ledger = this.#newLedger();
  }

  /** A ledger with this run's handlers and verifier, as the site's code would set one up. */
  #newLedger(): Ledger {
    const ledger = new Ledger({
      now: () => this.clock,
      newId: this.#newId,
      verify: (req) => this.#verify(req),
      stepTimeoutMs: STEP_TIMEOUT_MS,
    });

    this.ledger = ledger;

    for (const [name, a] of Object.entries(ACTIONS) as [ActionName, (typeof ACTIONS)[ActionName]][]) {
      this.ledger.register(name, {
        risk: a.risk,
        creates: a.creates,
        ...(a.risk !== "read" && { apply: (r: ChangeRecord) => this.#step("apply", r) }),
        ...(a.risk === "reversible" && { revert: (r: ChangeRecord) => this.#step("revert", r) }),
      });
    }

    for (const type of ["change", "human", "batchstart", "batchend"]) {
      this.ledger.addEventListener(type, (e) => this.#onEvent(type, (e as CustomEvent).detail));
    }

    return ledger;
  }

  /** Export, import into a fresh ledger, carry on. Only between calls that have all settled. */
  #reimport(shuffle: number) {
    const all = [...new Set(this.batches)].flatMap((b) => this.ledger.export({ batch: b, redact: (r) => r }));
    // `shuffle` comes from fast-check, so a failing order reproduces from the run's seed.
    let x = shuffle;

    for (let i = all.length - 1; i > 0; i--) {
      x = (Math.imul(x, 1103515245) + 12345) | 0;
      const j = (x >>> 8) % (i + 1);
      [all[i], all[j]] = [all[j]!, all[i]!];
    }

    const old = this.ledger;
    const next = this.#newLedger();
    const seen: string[] = [];

    for (const type of ["change", "human", "batchstart", "batchend", "active"])
      next.addEventListener(type, () => seen.push(type));
    next.import(all);

    if (seen.length) this.fail(`import fired ${seen.join(", ")}`);

    for (const r of all) {
      const got = next.get(r.id);

      if (!isDeepStrictEqual(got, old.get(r.id)))
        this.fail(`${r.id} changed in the round trip: ${JSON.stringify(got)}`);
    }

    const last = all.sort((a, b) => a.seq - b.seq).at(-1);
    this.batches = last ? this.batches.slice(0, this.batches.indexOf(last.batch) + 1) : [];

    if (next.batch?.id !== last?.batch || next.batch?.running)
      this.fail(`imported batch ${JSON.stringify(next.batch)}`);
  }

  fail(msg: string) {
    this.problems.push(msg);
  }

  #attempt(kind: string, seq: number) {
    const k = `${kind}:${seq}`;
    const n = this.#attempts.get(k) ?? 0;
    this.#attempts.set(k, n + 1);

    return n;
  }

  #later<T>(fn: () => T): Promise<T> {
    return (this.s ? this.s.schedule(Promise.resolve()) : Promise.resolve()).then(fn);
  }

  #step(kind: "apply" | "revert", r: ChangeRecord): void | Promise<void> {
    const attempt = this.#attempt(kind, r.seq);
    const outcome = decide.step(this.script, kind, r.seq, attempt);
    let gen = 0;

    if (kind === "apply") {
      const a = this.#applies.get(r.id) ?? { running: 0, ok: 0, calls: 0, gen: 0 };
      this.#applies.set(r.id, a);

      if (a.running) this.fail(`apply ran twice at once for ${r.id}`);

      if (a.ok) this.fail(`apply ran again after it succeeded for ${r.id}`);

      if (r.risk === "reversible" && a.calls) this.fail(`reversible ${r.id} applied twice`);

      if (r.risk === "reversible" && (this.#confirmingIn(r.batch) || this.#final.has(r.batch)))
        this.fail(`agent change ${r.id} applied while its batch is being confirmed or final`);

      if (r.risk === "irreversible") {
        if (this.#status.get(r.id) !== "confirming")
          this.fail(`irreversible ${r.id} applied while ${this.#status.get(r.id)}`);
        const last = this.#verifyLog.findLast((v) => v.recordId === r.id);

        if (!last?.accepted) this.fail(`irreversible ${r.id} applied without an accepted proof`);
      }

      a.calls++;

      if (outcome === "hang") return hang(); // abandoned at stepTimeoutMs: never counts as running
      a.running++;
      gen = a.gen;
    } else {
      if (this.#final.has(r.batch)) this.fail(`undo of ${r.id} started in final batch`);

      if (this.#confirmingIn(r.batch)) this.fail(`undo of ${r.id} started while a confirm runs in its batch`);

      if (outcome === "hang") return hang();
    }

    const others = this.#writing.filter((w) => w.target === r.target.id && w.id !== r.id);
    const clash = kind === "revert" ? others[0] : others.find((w) => w.kind === "revert");

    if (clash) this.fail(`${kind} of ${r.id} started while ${clash.kind} of ${clash.id} runs on ${r.target.id}`);
    const writing = { id: r.id, target: r.target.id, kind };
    this.#writing.push(writing);

    if (kind === "apply") this.#lastApply = r.id;

    const finish = () => {
      this.#writing = this.#writing.filter((w) => w !== writing);

      if (outcome === "ok") {
        const v = (kind === "apply" ? r.after : r.before) as { v: string };
        this.values.set(r.target.id, v.v);
      }

      if (kind === "apply") {
        const a = this.#applies.get(r.id)!;

        if (a.gen === gen) {
          a.running--;

          if (outcome === "ok") a.ok++;
        }
      }

      if (outcome === "fail") throw new Error(`${kind} failed`);
    };

    return decide.async(this.script, kind, r.seq, attempt) ? this.#later(finish) : finish();
  }

  /** What an undo of `r` starting now locks, worked out from the events seen so far. */
  #scope(r: { id: string; seq: number; batch: string; action: string; target: string }): UndoScope {
    const scope = new Set<string>();
    const batches = new Set([r.batch]);
    const liveAtStart = new Set<string>();

    if (ACTIONS[r.action as ActionName].creates) {
      for (const [id, o] of this.#info) {
        const st = this.#status.get(id)!;

        if (id === r.id || o.seq <= r.seq || o.target !== r.target || !LIVE.includes(st)) continue;

        if (st === "applied" && this.#final.has(this.#batchOf.get(id)!)) continue; // out of the cascade's reach
        scope.add(id);

        if (st === "applied") {
          batches.add(this.#batchOf.get(id)!);
          liveAtStart.add(id);
        }
      }
    }

    return { scope, batches, liveAtStart };
  }

  #startUndo(r: ChangeRecord) {
    const pre = this.#pres.find((m) => m.has(r.id));
    const u = pre?.get(r.id) ?? this.#scope({ ...r, target: r.target.id });
    pre?.delete(r.id);

    for (const [id, st] of this.#status) {
      if (st === "confirming" && (u.scope.has(id) || u.batches.has(this.#batchOf.get(id)!)))
        this.fail(`undo of ${r.id} started while ${id} is being confirmed in a batch it covers`);
    }

    this.#undos.set(r.id, u);
    const later = this.#laterChange(r.id, u);

    if (later) this.fail(`undo of ${r.id} started while the later change ${later} on its target stands`);
  }

  /** A later record on `id`'s target whose change stands and that this undo's cascade won't revert. */
  #laterChange(id: string, u: UndoScope): string | undefined {
    const r = this.#info.get(id)!;
    const mine = this.#landed.get(id) ?? 0;

    for (const [o, info] of this.#info) {
      const st = this.#status.get(o)!;

      if (o === id || info.target !== r.target || u.liveAtStart.has(o)) continue;

      if (st === "confirming" || (STANDS.includes(st) && (this.#landed.get(o) ?? 0) > mine)) return o;
    }

    return undefined;
  }

  /** Once settled: each target holds the `after` of its newest standing record, or its start value. */
  checkValues() {
    for (const t of TARGETS) {
      const newest = this.ids
        .map((id) => this.ledger.get(id)!)
        .filter((r) => r.target.id === t.id && (r.status === "applied" || r.status === "confirmed"))
        .sort((a, b) => this.#landed.get(a.id)! - this.#landed.get(b.id)!)
        .at(-1);

      const want = newest ? (newest.after as { v: string }).v : "start";
      const got = this.values.get(t.id) ?? "start";

      if (got !== want) this.fail(`${t.id} holds ${got}, but its newest standing change says ${want}`);
    }
  }

  /** Cascade: once a create is undone, every record in its starting scope is settled. */
  #afterUncreate(c: ChangeRecord) {
    const u = this.#undos.get(c.id);

    if (!u) {
      this.fail(`undo of ${c.id} finished without starting`);

      return;
    }

    for (const id of u.scope) {
      const st = this.#status.get(id)!;

      if (TERMINAL.includes(st)) continue;

      if (st === "applied" && !u.liveAtStart.has(id)) continue;
      this.fail(`${id} is still ${st} after the create ${c.id} on its target was undone`);
    }
  }

  #confirmingIn(batch: string) {
    return [...this.#status].some(([id, st]) => st === "confirming" && this.#batchOf.get(id) === batch);
  }

  #verify({
    record,
    challenge,
    proof,
  }: {
    record: ChangeRecord;
    challenge: { recordId: string; nonce: string };
    proof: unknown;
  }) {
    const mode = decide.verify(this.script, record.seq, this.#attempt("verify", record.seq));

    const valid =
      typeof proof === "object" &&
      proof !== null &&
      this.#tokens.get(proof) === challenge.nonce &&
      challenge.recordId === record.id;

    const entry = {
      recordId: record.id,
      nonce: challenge.nonce,
      proof,
      accepted: valid && (mode === "sync" || mode === "async" || mode === "slow"),
    };

    if (this.#verifyLog.some((v) => v.nonce === challenge.nonce)) this.fail(`challenge ${challenge.nonce} used twice`);
    this.#verifyLog.push(entry);

    if (mode === "throws") throw new Error("verifier down");

    if (mode === "hangs") return hang();

    if (mode === "truthy") return (valid ? "yes" : false) as unknown as boolean;

    if (mode === "slow")
      return this.#later(() => {
        this.clock += SLOW_MS;

        return valid;
      });

    return mode === "async" ? this.#later(() => valid) : valid;
  }

  #onEvent(type: string, detail: unknown) {
    if (type === "human") {
      const d = detail as HumanDetail;
      this.human.push(d.kind);

      if (d.kind === "revert-all") {
        if (!d.records.length) this.fail("revert-all event with no records");

        for (const r of d.records) {
          if (r.status !== "reverted" || this.ledger.get(r.id)?.status !== "reverted")
            this.fail(`revert-all lists ${r.id}, which is not reverted`);

          if (r.revertedBy !== "person") continue;

          if (ACTIONS[r.action as ActionName].creates) this.#afterUncreate(r);
          this.#undos.delete(r.id);
        }

        this.#capture?.push({ type });

        return;
      }

      const { kind, record } = d;

      if (kind === "revert") {
        if (ACTIONS[record.action as ActionName].creates) this.#afterUncreate(record);
        this.#undos.delete(record.id);
      }

      this.#capture?.push({ type });

      return;
    }

    if (type !== "change") {
      this.#capture?.push({ type });

      return;
    }

    const r = detail as ChangeRecord;
    this.#capture?.push({ type, id: r.id, status: r.status, record: r });
    const from: From = this.#status.get(r.id) ?? "new";
    this.took.add(`${from} → ${r.status}`);

    if (!allowed(from, r.status)) this.fail(`${r.id}: ${from} → ${r.status} is not in the model`);

    if (from === "applied" && r.status === "applied" && (this.#reviewed.get(r.id) || !r.reviewed))
      this.fail(`${r.id}: applied → applied without a keep`);

    if (from === "confirming" && r.status === "pending" && this.#enteredConfirming.get(r.id) !== "pending")
      this.fail(`${r.id}: back to pending, but came from ${this.#enteredConfirming.get(r.id)}`);

    if (r.status === "reverting") this.#startUndo(r);

    if (from === "reverting" && r.status === "applied") this.#undos.delete(r.id);

    const byCascade =
      (r.status === "reverted" && r.revertedBy === "cascade") ||
      (r.status === "declined" && r.declinedBy === "cascade");

    if (r.status === "declined" && from !== "declined") {
      const by = this.#declining === r.id ? "person" : "cascade";

      if (r.declinedBy !== by) this.fail(`${r.id}: declined with declinedBy ${r.declinedBy}, expected ${by}`);
    }

    if (byCascade && from !== r.status && ![...this.#undos.values()].some((u) => u.scope.has(r.id)))
      this.fail(`${r.id}: ${r.status} by a cascade that did not cover it when it started`);

    if (from === "confirming" && r.status === "failed" && r.error === "timed out") {
      const a = this.#applies.get(r.id);

      if (a) {
        a.gen++;
        a.running = 0;
      } // the ledger gave up on this apply; it may still finish on the site, and no longer locks its target
      this.#writing = this.#writing.filter((w) => w.id !== r.id);
    }

    // An undo that timed out (or failed) goes back to applied and lets go of its target.
    if (from === "reverting" && r.status === "applied")
      this.#writing = this.#writing.filter((w) => !(w.id === r.id && w.kind === "revert"));

    if (r.status === "confirming") {
      this.#enteredConfirming.set(r.id, from);

      for (const [undo, u] of this.#undos) {
        if (u.scope.has(r.id) || u.batches.has(r.batch))
          this.fail(`${r.id}: confirm started while the undo of ${undo} covers it or its batch`);
      }
    }

    if (from === "new" && r.status === "applied" && this.#final.has(r.batch))
      this.fail(`${r.id}: applied into a final batch`);

    if (r.status === "reverted" && this.#final.has(r.batch)) this.fail(`${r.id}: reverted in a final batch`);

    if (r.status === "confirmed") {
      const proofs = this.#verifyLog.filter((v) => v.recordId === r.id && v.accepted);

      const good = proofs.some(
        (v) => this.#issued.get(r.id)?.has(v.nonce) && this.#tokens.get(v.proof as object) === v.nonce,
      );

      if (!good) this.fail(`${r.id}: confirmed without a challenge and an accepted proof`);
      this.#final.add(r.batch);
    }

    const live = this.ledger.get(r.id);

    if (live && live.status !== r.status) this.fail(`${r.id}: event says ${r.status}, ledger says ${live.status}`);
    if ((from === "new" && r.status === "applied") || r.status === "confirmed")
      this.#landed.set(r.id, this.#landed.size);
    this.#info.set(r.id, { seq: r.seq, target: r.target.id, action: r.action });
    this.#status.set(r.id, r.status);
    this.#reviewed.set(r.id, r.reviewed);
    this.#batchOf.set(r.id, r.batch);
  }

  /** Runs the synchronous part of a call and returns the events it fired. */
  #declining: string | null = null;

  #sync<T>(fn: () => T): { value: T; events: Ev[] } {
    const events: Ev[] = [];
    this.#capture = events;

    try {
      return { value: fn(), events };
    } finally {
      this.#capture = null;
    }
  }

  /** `i` counts back from the latest record, so ops tend to hit recent ones. */
  #id(i: number) {
    return this.ids.length ? this.ids[this.ids.length - 1 - (i % this.ids.length)]! : "missing";
  }

  /** A person action: refusals fire no event (expiry found by the sweep aside). */
  #person(kind: string, id: string, events: Ev[], result: Promise<Result> | Result) {
    const settle = (res: Result) => {
      this.results.push({ kind, ok: res.ok });

      if (!res.ok && res.reason === BUSY) this.busy++;
      const started = events.some((e) => e.id === id && IN_PROGRESS.includes(e.status!));

      if (!res.ok && !started && !events.every((e) => e.type === "change" && e.status === "expired")) {
        this.fail(`refused ${kind} on ${id} fired ${events.map((e) => `${e.type}:${e.status ?? ""}`).join(", ")}`);
      }

      return res;
    };

    return result instanceof Promise ? result.then(settle) : Promise.resolve(settle(result));
  }

  #confirmAs(id: string, how: "person" | "junk" | "stale" | "noChallenge"): Promise<Result> {
    const evs: Ev[] = [];
    let proof: unknown = { forged: true };

    if (how !== "noChallenge") {
      const c = this.#sync(() => this.ledger.challenge(id));
      evs.push(...c.events);

      if (c.value.ok) {
        const set = this.#issued.get(id) ?? new Set();
        set.add(c.value.challenge.nonce);
        this.#issued.set(id, set);

        if (how === "person") {
          proof = {};
          this.#tokens.set(proof as object, c.value.challenge.nonce);
        }
      } else if (how === "person") {
        return this.#person("challenge", id, evs, c.value);
      }
    }

    if (how === "stale" || how === "noChallenge") proof = [...this.#tokens.keys()].at(-1) ?? proof; // replay an old person proof
    const r = this.#sync(() => this.ledger.confirm(id, proof));

    return this.#person(how === "person" ? "confirm" : "forged", id, [...evs, ...r.events], r.value);
  }

  /** Starts an op. Returns its outcome once it settles. */
  start(op: Op): Promise<Outcome> {
    const outcome = (p: Promise<Result>) => p.then((r) => (r.ok ? "ok" : "refused") as Outcome);

    switch (op.t) {
      case "start":
        this.batches.push(this.ledger.startBatch("intent", agent).id);

        return Promise.resolve("ok");
      case "revertAll":
        return this.#revertAll(op.back);
      case "end":
        this.ledger.endBatch();

        return Promise.resolve("ok");
      case "tick":
        this.clock += op.ms;

        return Promise.resolve("ok");
      case "wait":
        return Promise.resolve("ok");
      case "look":
        this.checkView();

        return Promise.resolve("ok");
      case "reimport":
        this.#reimport(op.shuffle);

        return Promise.resolve("ok");
      case "record": {
        this.#lastApply = undefined;
        const before = this.#sync(() =>
          this.ledger.record({
            action: op.action,
            target: TARGETS[op.target]!,
            after: { v: `w${++this.#writes}` },
            summary: `${op.action} ${op.target}`,
            ...(!op.noBefore && { before: { v: this.values.get(TARGETS[op.target]!.id) ?? "start" } }),
            ...(op.raise && { risk: "irreversible" as const }),
            ...(op.flag && { flag: { reason: "judgment call" } }),
            ...(op.expiresIn !== null && { expiresAt: this.clock + op.expiresIn }),
          }),
        );
        const applying = this.#lastApply;

        return before.value.then(
          (r) => {
            this.ids.push(r.id);

            return "ok" as Outcome;
          },
          (e: unknown) => {
            if (String(e).includes("The person is confirming")) this.busy++;

            // The ledger gave up on this apply and let go of its target; it may still finish on the site.
            if (applying && String(e).includes("timed out"))
              this.#writing = this.#writing.filter((w) => !(w.id === applying && w.kind === "apply"));

            return "throws" as Outcome;
          },
        );
      }

      case "revert": {
        const id = this.#id(op.i);
        const r = this.#sync(() => this.ledger.revert(id));

        return outcome(this.#person("revert", id, r.events, r.value));
      }

      case "keep": {
        const id = this.#id(op.i);
        const r = this.#sync(() => this.ledger.keep(id));

        return outcome(this.#person("keep", id, r.events, r.value));
      }

      case "decline": {
        const id = this.#id(op.i);
        this.#declining = id;
        const r = this.#sync(() => this.ledger.decline(id));
        this.#declining = null;

        return outcome(this.#person("decline", id, r.events, r.value));
      }

      case "confirm":
        return outcome(this.#confirmAs(this.#id(op.i), "person"));
      case "forge":
        return outcome(this.#confirmAs(this.#id(op.i), op.how));
    }
  }

  #revertAll(back: 0 | 1): Promise<Outcome> {
    const batch = back ? (this.batches.at(-2) ?? "missing") : this.batches.at(-1);
    // The scopes its lock covers, from what exists now (the ledger computes them before its first step).
    const pre = new Map<string, UndoScope>();

    for (const [id, o] of this.#info) {
      if (this.#batchOf.get(id) === batch && this.#status.get(id) === "applied")
        pre.set(id, this.#scope({ id, ...o, batch: batch! }));
    }

    this.#pres.push(pre);
    const call = this.#sync(() => this.ledger.revertAll(back ? { batch } : {}));
    const started = call.events.some((e) => e.status === "reverting");

    // A call that runs always marks its first record reverting before it awaits anything.
    if (!started) this.#pres.splice(this.#pres.indexOf(pre), 1);

    return call.value.then((res: RevertAllResult) => {
      if (started) this.#pres.splice(this.#pres.indexOf(pre), 1);
      this.results.push({ kind: "revert-all", ok: res.reverted > 0 });
      this.lastRevertAll = res.reverted;

      if (!res.ok && res.reason === BUSY) this.busy++;

      if (res.ok !== (res.reverted > 0 && !("reason" in res)))
        this.fail(`revertAll result ${JSON.stringify(res)} is inconsistent`);

      if (!started && res.reverted) this.fail("revertAll reverted records without starting");

      if (!started && !call.events.every((e) => e.type === "change" && e.status === "expired"))
        this.fail(`refused revertAll fired ${call.events.map((e) => `${e.type}:${e.status ?? ""}`).join(", ")}`);

      return res.ok ? "ok" : "refused";
    });
  }

  /** Concurrent: fire and keep going. */
  launch(op: Op) {
    this.#pending.push(this.start(op).catch((e) => this.fail(`op threw: ${e}`)));
  }

  /** Lets the scheduler run until `p` settles. A promise that never settles is a failure, not a hang. */
  async settle<T>(p: Promise<T>): Promise<T | undefined> {
    if (!this.s) return p;
    let done = false;

    const out = p.finally(() => {
      done = true;
    });

    for (let spins = 0; !done; spins++) {
      if (spins > 10_000) {
        this.fail("an op never settled");

        return undefined;
      }

      if (this.s.count() > 0) await this.s.waitAll();
      else await new Promise((r) => setTimeout(r, 0));
    }

    return out;
  }

  async drain() {
    await this.settle(Promise.all(this.#pending));
  }

  /** Undecided records are in view, and the summary counts what is in view. */
  checkView() {
    const cur = this.ledger.current();
    const sum = this.ledger.summary();
    const inView = new Set(cur.map((r) => r.id));

    for (const id of this.ids) {
      const st = this.ledger.get(id)!.status;

      if (UNDECIDED.includes(st) && !inView.has(id)) this.fail(`${id} is ${st} but not in current()`);
    }

    const n = (...sts: Status[]) => cur.filter((r) => sts.includes(r.status)).length;

    if (sum.pending !== n("pending", "confirming"))
      this.fail(`summary.pending ${sum.pending} ≠ ${n("pending", "confirming")}`);

    if (sum.failed !== n("failed")) this.fail(`summary.failed ${sum.failed} ≠ ${n("failed")}`);
    const text = this.ledger.toAgentText();

    if (sum.pending && !text.includes("Do not report this as done")) this.fail("agent text hides pending work");
  }

  /** After everything settled: nothing in flight, human events match successes, and no lock leaked. */
  async checkQuiet() {
    for (const id of this.ids) {
      const st = this.ledger.get(id)!.status;

      if (IN_PROGRESS.includes(st)) this.fail(`${id} left ${st}`);
    }

    const ok = (k: string) => this.results.filter((r) => r.kind === k && r.ok).length;

    for (const k of ["revert", "keep", "confirm", "decline", "revert-all"]) {
      if (this.human.filter((h) => h === k).length !== ok(k))
        this.fail(`${k}: ${ok(k)} ok results but ${this.human.filter((h) => h === k).length} human events`);
    }

    if (ok("forged")) this.fail("a forged confirm succeeded");
    this.checkView();

    for (const id of this.ids) {
      const st = this.ledger.get(id)!.status;

      if (st !== "applied" && st !== "pending" && st !== "failed") continue;
      const res = await this.settle(st === "applied" ? this.ledger.revert(id) : this.#confirmAs(id, "person"));

      if (res && !res.ok && res.reason === BUSY) this.fail(`${id} still locked after everything settled`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Generators

const recordOp = fc.record({
  t: fc.constant("record" as const),
  action: fc.constantFrom<ActionName>("look", "edit", "add", "pay"),
  target: fc.integer({ min: 0, max: 1 }),
  noBefore: fc.integer({ min: 0, max: 6 }).map((n) => n === 0),
  raise: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
  flag: fc.boolean(),
  expiresIn: fc.option(fc.integer({ min: 0, max: 30 }), { freq: 2 }),
});

const idx = fc.integer({ min: 0, max: 5 });

const personOp = fc.oneof(
  { arbitrary: fc.record({ t: fc.constant("revert" as const), i: idx }), weight: 4 },
  { arbitrary: fc.record({ t: fc.constant("keep" as const), i: idx }), weight: 2 },
  { arbitrary: fc.record({ t: fc.constant("decline" as const), i: idx }), weight: 1 },
  { arbitrary: fc.record({ t: fc.constant("revertAll" as const), back: fc.constantFrom<0 | 1>(0, 0, 1) }), weight: 2 },
  { arbitrary: fc.record({ t: fc.constant("confirm" as const), i: idx }), weight: 4 },
  {
    arbitrary: fc.record({
      t: fc.constant("forge" as const),
      i: idx,
      how: fc.constantFrom("junk" as const, "stale" as const, "noChallenge" as const),
    }),
    weight: 2,
  },
);

const baseOp: fc.Arbitrary<Op> = fc.oneof(
  { arbitrary: fc.constant({ t: "start" as const }), weight: 2 },
  { arbitrary: fc.constant({ t: "end" as const }), weight: 1 },
  { arbitrary: recordOp, weight: 6 },
  { arbitrary: personOp, weight: 8 },
  { arbitrary: fc.record({ t: fc.constant("tick" as const), ms: fc.integer({ min: 0, max: 20 }) }), weight: 2 },
  { arbitrary: fc.constant({ t: "look" as const }), weight: 1 },
);

const concurrentOp: fc.Arbitrary<Op> = fc.oneof(
  { arbitrary: baseOp, weight: 3 },
  { arbitrary: fc.record({ t: fc.constant("wait" as const), n: fc.integer({ min: 1, max: 4 }) }), weight: 1 },
);

const rec = (action: ActionName, target: number): Op => ({
  t: "record",
  action,
  target,
  noBefore: false,
  raise: false,
  flag: false,
  expiresIn: null,
});

/**
 * Shapes random runs rarely hit on their own: undoing a create whose cascade reaches a later batch,
 * overlapping with a confirm in that batch, on the same target or not.
 */
const target = fc.integer({ min: 0, max: 1 });

const motif: fc.Arbitrary<Op[]> = fc.oneof(
  fc
    .record({ t: target, u: target })
    .map(({ t, u }): Op[] => [
      rec("add", t),
      { t: "wait", n: 4 },
      { t: "start" },
      rec("edit", t),
      rec("pay", u),
      { t: "wait", n: 4 },
      { t: "revert", i: 2 },
      { t: "confirm", i: 0 },
    ]),
  // An agent change arriving while a confirm in its batch runs.
  fc
    .record({ t: target, u: target })
    .map(({ t, u }): Op[] => [
      { t: "start" },
      rec("pay", u),
      { t: "wait", n: 4 },
      { t: "confirm", i: 0 },
      rec("edit", t),
    ]),
  // Undo all after a run, overlapping a confirm in that batch or an undo on the same target.
  fc
    .record({
      t: target,
      u: target,
      o: fc.constantFrom<Op>({ t: "confirm", i: 0 }, { t: "revert", i: 1 }, { t: "revertAll", back: 1 }),
    })
    .map(({ t, u, o }): Op[] => [
      { t: "start" },
      rec("add", t),
      rec("edit", t),
      rec("pay", u),
      rec("edit", u),
      { t: "end" },
      { t: "wait", n: 4 },
      { t: "revertAll", back: 0 },
      o,
      { t: "wait", n: 4 },
    ]),
  // A confirm that may fail, then the record's time runs out.
  target.map((u): Op[] => [
    { t: "start" },
    { ...rec("pay", u), expiresIn: 5 } as Op,
    { t: "wait", n: 4 },
    { t: "confirm", i: 0 },
    { t: "wait", n: 4 },
    { t: "tick", ms: 10 },
    { t: "look" },
  ]),
);

const concurrentRun = fc
  .array(fc.oneof({ arbitrary: concurrentOp.map((op) => [op]), weight: 12 }, { arbitrary: motif, weight: 1 }), {
    minLength: 10,
    maxLength: 60,
    size: "medium",
  })
  .map((chunks) => chunks.flat());

const script: fc.Arbitrary<Script> = fc.record({
  steps: fc.array(fc.constantFrom<StepOutcome>("ok", "ok", "ok", "ok", "ok", "fail", "fail", "hang"), {
    minLength: 1,
    maxLength: 7,
  }),
  asyncs: fc.array(fc.boolean(), { minLength: 1, maxLength: 7 }),
  verifyModes: fc.array(
    fc.constantFrom<VerifyMode>("sync", "async", "slow", "sync", "async", "throws", "truthy", "hangs"),
    { minLength: 1, maxLength: 7 },
  ),
});

/** Most runs start with a batch, so records land. */
const withStart = (ops: fc.Arbitrary<Op[]>) => ops.map((xs) => [{ t: "start" } as Op, ...xs]);

// ---------------------------------------------------------------------------------------------

describe("the state machine as written", () => {
  it("terminal statuses, and done, have no way out", () => {
    for (const s of TERMINAL) expect(TRANSITIONS.filter((t) => t.from === s)).toEqual([]);
  });

  it("in-progress statuses are only entered by a person action and always have a way out that is not in progress", () => {
    for (const s of IN_PROGRESS) {
      expect(TRANSITIONS.filter((t) => t.to === s).every((t) => /^(revert|confirm)\(\)/.test(t.on))).toBe(true);
      expect(TRANSITIONS.filter((t) => t.from === s && !IN_PROGRESS.includes(t.to)).length).toBeGreaterThan(1);
    }
  });

  it("confirmed is only reached from confirming, after verify", () => {
    expect(TRANSITIONS.filter((t) => t.to === "confirmed")).toEqual([
      expect.objectContaining({ from: "confirming", on: expect.stringMatching(/^verified/) }),
    ]);
  });

  it("docs/SPEC.md's state machine section carries the same transitions, in its table and its diagram", () => {
    const spec = readFileSync(new URL("../../../docs/SPEC.md", import.meta.url), "utf8");
    const start = spec.indexOf("### Status state machine");
    expect(start).toBeGreaterThan(-1);
    const rest = spec.slice(spec.indexOf("\n", start));
    const section = rest.slice(0, rest.search(/^#{2,3} /m));
    const edges = TRANSITIONS.map((t) => `${t.from} → ${t.to}`).sort();
    const rows = [...section.matchAll(/^\| `(\w+)` \| `(\w+)` \|/gm)].map((m) => `${m[1]} → ${m[2]}`);
    expect(rows.sort()).toEqual(edges);
    const arrows = [...section.matchAll(/^\s+(\[\*\]|\w+) --> (\[\*\]|\w+)/gm)].map((m) => [m[1], m[2]] as const);

    const diagram = arrows
      .filter(([, to]) => to !== "[*]")
      .map(([from, to]) => `${from === "[*]" ? "new" : from} → ${to}`);

    expect(diagram.sort()).toEqual(edges);
    expect(
      arrows
        .filter(([, to]) => to === "[*]")
        .map(([from]) => from)
        .sort(),
    ).toEqual([...TERMINAL].sort());
  });
});

describe("the real ledger against the model", () => {
  /** Each call finishes before the next starts; every status, outcome and view matches the model. */
  async function sequential(sc: Script, ops: Op[], coverage: Coverage) {
    const run = new Run(sc);
    const model = new Model(sc);

    for (const [n, op] of ops.entries()) {
      const got = await run.start(op);
      const want = model.apply(op);
      expect(got, `op ${n} ${JSON.stringify(op)}`).toBe(want);

      if (op.t === "revertAll") expect(run.lastRevertAll, `reverted count, op ${n}`).toBe(model.lastRevertAll);
      expect(run.ids.length).toBe(model.recs.length);
      const view = run.ledger.current().map((r) => run.ids.indexOf(r.id));
      expect(view, `view after op ${n}`).toEqual(model.view());
      run.ids.forEach((id, i) => {
        const r = run.ledger.get(id)!;
        expect({ i, status: r.status, reviewed: r.reviewed }, `after op ${n}`).toEqual({
          i,
          status: model.recs[i]!.status,
          reviewed: model.recs[i]!.reviewed,
        });
      });
      expect(run.ledger.summary().final).toBe(model.batch ? model.final(model.batch.id) : false);
      expect(run.ledger.batch?.running ?? null, `batch running after op ${n}`).toBe(model.batch?.running ?? null);
    }

    expect(run.busy, "BUSY while calls ran one at a time").toBe(0);
    run.checkValues();
    await run.checkQuiet();
    expect(run.problems.join("\n")).toBe("");
    coverage.add(run.took);
  }

  it("one call at a time: statuses, outcomes and the view match the reference model exactly", async () => {
    const coverage = new Coverage();
    await fc.assert(
      fc.asyncProperty(
        script,
        withStart(fc.array(baseOp, { minLength: 10, maxLength: 60, size: "medium" })),
        async (sc, ops) => {
          await sequential(sc, ops, coverage);
        },
      ),
      { numRuns: 1500 },
    );
    coverage.check();
  }, 60_000);

  it("export, import, carry on: after any number of round trips, statuses and views still match the model", async () => {
    const coverage = new Coverage();

    const withReimport: fc.Arbitrary<Op> = fc.oneof(
      { arbitrary: baseOp, weight: 10 },
      { arbitrary: fc.record({ t: fc.constant("reimport" as const), shuffle: fc.integer() }), weight: 1 },
    );

    await fc.assert(
      fc.asyncProperty(
        script,
        withStart(fc.array(withReimport, { minLength: 10, maxLength: 60, size: "medium" })),
        async (sc, ops) => {
          await sequential(sc, ops, coverage);
        },
      ),
      { numRuns: 1000 },
    );
    coverage.check();
  }, 60_000);

  it("overlapping calls in any order: every invariant holds", async () => {
    const coverage = new Coverage();
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), script, withStart(concurrentRun), async (s, sc, ops) => {
        const run = new Run(sc, s);

        for (const op of ops) {
          if (op.t === "wait") {
            await new Promise((r) => setImmediate(r)); // let settled ops land (ids, outcomes) first

            for (let k = 0; k < op.n && s.count() > 0; k++) await s.waitOne();
          } else run.launch(op);
        }

        await run.drain();
        await run.checkQuiet();
        expect(run.problems.join("\n")).toBe("");
        coverage.add(run.took);
      }),
      { numRuns: Number(process.env.RUNS ?? 1000) },
    );
    coverage.check();
  }, 120_000);
});
