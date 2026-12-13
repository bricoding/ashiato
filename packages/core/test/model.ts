/**
 * The ledger's status state machine, written down as data, plus a reference model that predicts
 * exact statuses for a sequence of calls that each run to completion. `state-machine.test.ts`
 * checks the real `Ledger` against both, and `docs/SPEC.md` carries the same table.
 */
import type { Risk, Status } from "../src/index.js";

export type From = Status | "new";

/** Every status change the ledger may make, and what causes it. Nothing else is allowed. */
export const TRANSITIONS: readonly { from: From; to: Status; on: string }[] = [
  { from: "new", to: "done", on: "record(): read action" },
  { from: "new", to: "applied", on: "record(): reversible, has before and revert(), apply() succeeded" },
  { from: "new", to: "pending", on: "record(): irreversible, or no before, or no revert()" },
  { from: "applied", to: "applied", on: "keep(): flagged and not yet kept (sets reviewed)" },
  {
    from: "applied",
    to: "reverting",
    on: "revert(), or revertAll() for each applied record of its batch, newest first: batch not final, no overlapping step, no later change on its target stands outside its cascade (revertAll: batch not running)",
  },
  { from: "reverting", to: "reverted", on: "revert() handler succeeded" },
  {
    from: "reverting",
    to: "applied",
    on: "revert() handler failed or timed out (revertAll stops there); or import() of a record stored while reverting",
  },
  {
    from: "applied",
    to: "reverted",
    on: "cascade: an earlier creates action on the same target was undone; batch not final",
  },
  { from: "pending", to: "confirming", on: "confirm(): challenge issued, no overlapping step" },
  { from: "failed", to: "confirming", on: "confirm(): retry with a new challenge" },
  { from: "confirming", to: "pending", on: "verify did not return true, or timed out (came from pending)" },
  {
    from: "confirming",
    to: "failed",
    on: 'verify did not return true or timed out (came from failed), or apply() failed or timed out; or import() of a record stored while confirming (error "interrupted")',
  },
  { from: "confirming", to: "expired", on: "verified, but past expiresAt" },
  {
    from: "confirming",
    to: "confirmed",
    on: "verified, in time, apply() succeeded; ends its batch if running, batch becomes final",
  },
  { from: "pending", to: "declined", on: "decline(), or cascade" },
  { from: "failed", to: "declined", on: "decline(), or cascade" },
  {
    from: "pending",
    to: "expired",
    on: "sweep: past expiresAt (runs before every person action and every read of the view)",
  },
  { from: "failed", to: "expired", on: "sweep: past expiresAt" },
];

export const IN_PROGRESS: readonly Status[] = ["reverting", "confirming"];
export const TERMINAL: readonly Status[] = ["done", "reverted", "declined", "confirmed", "expired"];

/** Undecided: must stay in view. */
export const UNDECIDED: readonly Status[] = ["pending", "confirming", "failed"];

export const allowed = (from: From, to: Status) => TRANSITIONS.some((t) => t.from === from && t.to === to);

// ---------------------------------------------------------------------------------------------
// Scenario: the actions every generated run uses.

export type ActionName = "look" | "edit" | "add" | "pay";

export const ACTIONS: Record<ActionName, { risk: Risk; creates?: boolean }> = {
  look: { risk: "read" },
  edit: { risk: "reversible" },
  add: { risk: "reversible", creates: true },
  pay: { risk: "irreversible" },
};

export type Op =
  | { t: "start" }
  | { t: "end" }
  | {
      t: "record";
      action: ActionName;
      target: number;
      noBefore: boolean;
      raise: boolean;
      flag: boolean;
      expiresIn: number | null;
    }
  | { t: "revert" | "keep" | "decline" | "confirm"; i: number }
  /** `back` 0: no option (the latest batch); 1: `{ batch }` naming the batch before it. */
  | { t: "revertAll"; back: 0 | 1 }
  | { t: "forge"; i: number; how: "junk" | "stale" | "noChallenge" }
  | { t: "tick"; ms: number }
  | { t: "look" }
  /** Export every record in full, import them into a fresh ledger with the same handlers, and carry on there. */
  | { t: "reimport"; shuffle: number }
  /** Concurrent runs only: let the scheduler finish up to `n` handler steps. */
  | { t: "wait"; n: number };

/**
 * `slow`: async, and the person takes SLOW_MS to verify, so a record can expire mid-confirm.
 * `hangs`: never settles, so the ledger's stepTimeoutMs gives up on it.
 */
export type VerifyMode = "sync" | "async" | "slow" | "hangs" | "throws" | "truthy";

/** What a handler step does: finish, throw, or never settle (until stepTimeoutMs). */
export type StepOutcome = "ok" | "fail" | "hang";

export const SLOW_MS = 25;

/** Handler and verifier behaviour, decided by the record's seq and attempt number, so model and run agree. */
export interface Script {
  steps: StepOutcome[];
  asyncs: boolean[];
  verifyModes: VerifyMode[];
}

const pick = <T>(xs: T[], seq: number, attempt: number, salt: number): T =>
  xs[(seq * 7 + attempt * 3 + salt) % xs.length]!;

export const decide = {
  step: (s: Script, kind: "apply" | "revert", seq: number, attempt: number) =>
    pick(s.steps, seq, attempt, kind === "apply" ? 0 : 1),
  async: (s: Script, kind: "apply" | "revert", seq: number, attempt: number) =>
    pick(s.asyncs, seq, attempt, kind === "apply" ? 0 : 1),
  verify: (s: Script, seq: number, attempt: number) => pick(s.verifyModes, seq, attempt, 2),
};

// ---------------------------------------------------------------------------------------------
// Reference model: what the ledger should do when each call finishes before the next starts.

interface MRecord {
  batch: number;
  seq: number;
  target: number;
  risk: Risk;
  creates: boolean;
  flag: boolean;
  reviewed: boolean;
  status: Status;
  expiresAt?: number;
  /** When its change reached the site: at record() if reversible, at its confirm if irreversible. */
  landed?: number;
  /** At its confirm: the highest seq so far. Stored, so an import keeps where the confirm landed. */
  confirmedAfterSeq?: number;
}

export type Outcome = "ok" | "refused" | "throws";

export class Model {
  recs: MRecord[] = [];
  batch: { id: number; running: boolean } | null = null;
  /** Batches `revertAll({ batch })` can name, oldest first: started ones, cut back to the latest record's after an import. */
  batches: number[] = [];
  clock = 1000;
  #seq = 0;
  #lands = 0;
  #batches = 0;
  #attempts = new Map<string, number>();
  #challenged = new Set<MRecord>();

  constructor(readonly script: Script) {}

  #attempt(kind: string, seq: number): number {
    const k = `${kind}:${seq}`;
    const n = this.#attempts.get(k) ?? 0;
    this.#attempts.set(k, n + 1);

    return n;
  }

  sweep(): void {
    for (const r of this.recs) {
      if ((r.status === "pending" || r.status === "failed") && r.expiresAt !== undefined && this.clock > r.expiresAt) {
        r.status = "expired";
        this.#challenged.delete(r);
      }
    }
  }

  final(batch: number): boolean {
    return this.recs.some((r) => r.batch === batch && r.status === "confirmed");
  }

  view(): number[] {
    this.sweep();

    return this.recs.flatMap((r, i) => (r.batch === this.batch?.id || UNDECIDED.includes(r.status) ? [i] : []));
  }

  #at(i: number): MRecord | undefined {
    return this.recs.length ? this.recs[this.recs.length - 1 - (i % this.recs.length)] : undefined;
  }

  apply(op: Op): Outcome {
    switch (op.t) {
      case "start":
        this.batch = { id: ++this.#batches, running: true };
        this.batches.push(this.batch.id);

        return "ok";
      case "reimport": {
        // One call at a time, nothing is in flight and no challenge is outstanding. The ledger knows
        // only its records: the latest record's batch becomes its batch, not running.
        const last = this.recs.at(-1);
        this.batch = last ? { id: last.batch, running: false } : null;
        this.batches = last ? this.batches.slice(0, this.batches.indexOf(last.batch) + 1) : [];
        this.#seq = last?.seq ?? 0;
        this.#challenged.clear();
        // Reversible records landed in seq order; a confirm right after the record its confirmedAfterSeq names.
        const landsAt = (r: MRecord) => (r.risk === "reversible" ? r.seq : r.confirmedAfterSeq! + 0.5);

        for (const r of this.recs
          .filter((o) => o.risk === "reversible" || o.status === "confirmed")
          .sort((a, b) => landsAt(a) - landsAt(b)))
          r.landed = ++this.#lands;

        return "ok";
      }

      case "end":
        if (this.batch) this.batch.running = false;

        return "ok";
      case "tick":
        this.clock += op.ms;

        return "ok";
      case "look":
      case "wait":
        return "ok";
      case "record":
        return this.#record(op);
      case "revert":
        return this.#revert(op.i);
      case "revertAll":
        return this.#revertAll(op.back);
      case "keep": {
        this.sweep();
        const r = this.#at(op.i);

        if (!r || r.status !== "applied" || !r.flag || r.reviewed) return "refused";
        r.reviewed = true;

        return "ok";
      }

      case "decline": {
        this.sweep();
        const r = this.#at(op.i);

        if (!r || (r.status !== "pending" && r.status !== "failed")) return "refused";
        r.status = "declined";
        this.#challenged.delete(r);

        return "ok";
      }

      case "confirm":
        return this.#confirm(op.i, true, true);
      case "forge":
        return this.#confirm(op.i, op.how !== "noChallenge", false);
    }
  }

  #record(op: Extract<Op, { t: "record" }>): Outcome {
    if (!this.batch?.running) return "throws";
    const a = ACTIONS[op.action];
    let risk: Risk = op.raise ? "irreversible" : a.risk;

    if (risk === "reversible" && op.noBefore) risk = "irreversible";

    if (risk !== "read" && a.risk === "read") return "throws"; // a read action has no apply()
    const seq = ++this.#seq;

    if (risk === "reversible" && decide.step(this.script, "apply", seq, this.#attempt("apply", seq)) !== "ok")
      return "throws";
    this.recs.push({
      batch: this.batch.id,
      seq,
      target: op.target,
      risk,
      creates: !!a.creates,
      flag: op.flag,
      reviewed: false,
      status: risk === "read" ? "done" : risk === "reversible" ? "applied" : "pending",
      ...(op.expiresIn !== null && { expiresAt: this.clock + op.expiresIn }),
      ...(risk === "reversible" && { landed: ++this.#lands }),
    });

    return "ok";
  }

  #revert(i: number): Outcome {
    this.sweep();
    const r = this.#at(i);

    if (!r || this.final(r.batch) || r.status !== "applied" || this.laterChange(r)) return "refused";

    return this.#undo(r) ? "ok" : "refused";
  }

  /** Records reverted by the last `revertAll`, for checking its `reverted` count. */
  lastRevertAll = 0;

  #revertAll(back: 0 | 1): Outcome {
    this.sweep();
    this.lastRevertAll = 0;
    const b = this.batch && (back ? this.batches.at(-2) : this.batch.id);

    if (!b || (b === this.batch!.id && this.batch!.running) || this.final(b)) return "refused";
    const todo = this.recs.filter((r) => r.batch === b && r.status === "applied").reverse();

    if (!todo.length) return "refused";

    for (const r of todo) {
      if (r.status !== "applied") continue;

      if (this.laterChange(r)) return "refused";
      const before = this.recs.filter((o) => o.status === "reverted").length;

      if (!this.#undo(r)) return "refused";
      this.lastRevertAll += this.recs.filter((o) => o.status === "reverted").length - before;
    }

    return "ok";
  }

  /**
   * A later record on the same target whose change still stands, which undoing `r` would write over.
   * A creates undo's cascade reverts later applied records outside final batches, so those don't count.
   */
  laterChange(r: MRecord): boolean {
    return this.recs.some(
      (o) =>
        o !== r &&
        o.target === r.target &&
        (o.status === "applied" || o.status === "confirmed") &&
        (o.landed ?? 0) > (r.landed ?? 0) &&
        !(r.creates && o.status === "applied" && o.seq > r.seq && !this.final(o.batch)),
    );
  }

  /** One undo step and its cascade. False if the handler failed. */
  #undo(r: MRecord): boolean {
    if (decide.step(this.script, "revert", r.seq, this.#attempt("revert", r.seq)) !== "ok") return false;
    r.status = "reverted";

    if (r.creates) {
      for (const o of this.recs) {
        if (o.seq <= r.seq || o.target !== r.target) continue;

        if (o.status === "applied" && !this.final(o.batch)) o.status = "reverted";
        else if (o.status === "pending" || o.status === "failed") {
          o.status = "declined";
          this.#challenged.delete(o);
        }
      }
    }

    return true;
  }

  /** `challenge` first if asked, then `confirm`; `person` means the proof answers that challenge. */
  #confirm(i: number, challenge: boolean, person: boolean): Outcome {
    const r = this.#at(i);

    if (!r) return "refused";

    if (challenge) {
      this.sweep();

      if (r.status !== "pending" && r.status !== "failed") {
        if (person) return "refused"; // the person's flow stops when the challenge is refused
      } else this.#challenged.add(r);
    }

    if (!this.#challenged.delete(r)) return "refused";
    this.sweep();

    if (r.status !== "pending" && r.status !== "failed") return "refused";
    const mode = decide.verify(this.script, r.seq, this.#attempt("verify", r.seq));

    if (mode === "slow") this.clock += SLOW_MS;

    if (!person || mode === "throws" || mode === "truthy" || mode === "hangs") return "refused"; // status goes back to what it was

    if (r.expiresAt !== undefined && this.clock > r.expiresAt) {
      r.status = "expired";

      return "refused";
    }

    if (decide.step(this.script, "apply", r.seq, this.#attempt("apply", r.seq)) !== "ok") {
      r.status = "failed";

      return "refused";
    }

    r.status = "confirmed";
    r.confirmedAfterSeq = Math.max(...this.recs.map((o) => o.seq));
    r.landed = ++this.#lands;

    if (this.batch?.id === r.batch) this.batch.running = false;

    return "ok";
  }
}
