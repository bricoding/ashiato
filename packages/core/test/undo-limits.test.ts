import { describe, expect, it } from "vitest";
import type { ChangeRecord, Handler, LedgerOptions, RecordInput, Status } from "../src/index.js";
import { agent, events, input, newLedger, spyHandler } from "./helpers.js";

const eggs = { id: "line-eggs", label: "Free-range eggs" };
const milk = { id: "line-milk", label: "Oat milk" };
const BUSY = "Another action on this is still running. Try again when it finishes.";
const LATE = "This can no longer be undone.";
const DAY = 24 * 60 * 60 * 1000;
const never = () => new Promise<boolean>(() => {});

/** The records are made at t=1000. Each step moves the clock by `tick`, then undoes record `revert` or all of them. */
type Step = { tick?: number; revert: number | "all" };

type Case = {
  name: string;
  extra?: (log: string[]) => Partial<Handler>;
  opts?: LedgerOptions;
  inputs?: Partial<RecordInput>[];
  /** `reversibleUntil` of each record, as returned and as exported. */
  until?: (number | undefined)[];
  steps?: Step[];
  /** What each step returns, and how many `change` events it fired. */
  results?: object[];
  changes?: number[];
  /** Indices of the records whose revert handler ran, in order. */
  reverted?: number[];
  statuses?: Status[];
  log?: string[];
  /** `failed.reason` of each `revert-all` human event, in order. */
  failed?: string[];
};

const ok = { ok: true };

const refused = (reason: string, reverted?: number) =>
  reverted === undefined ? { ok: false, reason } : { ok: false, reason, reverted };

const read = { action: "history.read", target: eggs, before: undefined, after: null, reversibleUntil: 5000 };
const order = { action: "order.place", target: eggs, before: undefined, after: 1, reversibleUntil: 5000 };
const noBefore = { before: undefined, after: 1, reversibleUntil: 5000 };

const cases: Case[] = [
  { name: "reversibleUntil is kept from the input", inputs: [{ reversibleUntil: 5000 }], until: [5000] },
  {
    name: "undoForMs counts from the record's time",
    extra: () => ({ undoForMs: 7 * DAY }),
    inputs: [{}],
    until: [1000 + 7 * DAY],
  },
  {
    name: "with both, the earlier wins: a call can shorten the site's window, never extend it",
    extra: () => ({ undoForMs: 1000 }),
    inputs: [{ reversibleUntil: 1500 }, { reversibleUntil: 9999 }],
    until: [1500, 2000],
  },
  {
    name: "it is not set on read, irreversible or no-before records",
    inputs: [read, order, noBefore],
    until: [undefined, undefined, undefined],
  },
  {
    name: "past it, undo refuses, calls no handler, fires no event; exactly at it is still allowed",
    inputs: [{ reversibleUntil: 2000 }, { target: milk, reversibleUntil: 2000 }],
    steps: [
      { tick: 1000, revert: 1 },
      { tick: 1, revert: 0 },
    ],
    results: [ok, refused(LATE)],
    changes: [2, 0],
    reverted: [1],
    statuses: ["applied", "reverted"],
  },
  {
    name: "revertAll stops at the first record past its limit, newest first",
    inputs: [{ reversibleUntil: 1500 }, { target: milk, reversibleUntil: 99_999 }],
    steps: [{ tick: 1000, revert: "all" }],
    results: [refused(LATE, 1)],
    failed: [LATE],
    reverted: [1],
    statuses: ["applied", "reverted"],
  },
  {
    name: "revertAll with nothing it may undo is refused and fires nothing",
    inputs: [{ reversibleUntil: 1500 }],
    steps: [{ tick: 1000, revert: "all" }],
    results: [refused(LATE, 0)],
    changes: [0],
    reverted: [],
  },
  {
    name: "canRevert true lets the undo run",
    extra: () => ({ canRevert: () => true }),
    steps: [{ revert: 0 }],
    results: [ok],
    reverted: [0],
  },
  {
    name: "canRevert async true lets the undo run",
    extra: () => ({ canRevert: async () => true }),
    steps: [{ revert: 0 }],
    results: [ok],
    reverted: [0],
  },
  {
    name: "canRevert gets a copy of the record, with its id and before",
    extra: (log) => ({
      canRevert: (r) => {
        log.push(`${r.id} ${JSON.stringify(r.before)}`);
        r.before = { qty: 99 };

        return true;
      },
    }),
    steps: [{ revert: 0 }],
    results: [ok],
    log: ['c2 {"qty":1}'],
  },
  {
    name: "canRevert is called with the applied record before the handler",
    extra: (log) => ({
      canRevert: (r) => {
        log.push(`can ${r.status}`);

        return true;
      },
      revert: () => {
        log.push("revert");
      },
    }),
    steps: [{ revert: 0 }],
    results: [ok],
    statuses: ["reverted"],
    log: ["can applied", "revert"],
  },
  {
    name: "canRevert false refuses with a generic reason",
    extra: () => ({ canRevert: () => false }),
    steps: [{ revert: 0 }],
    results: [refused("This can't be undone now.")],
    changes: [0],
    reverted: [],
    statuses: ["applied"],
  },
  {
    name: "canRevert string refuses with that reason",
    extra: () => ({ canRevert: () => "You changed this since. Undo it by hand." }),
    steps: [{ revert: 0 }],
    results: [refused("You changed this since. Undo it by hand.")],
    changes: [0],
    reverted: [],
    statuses: ["applied"],
  },
  {
    name: "canRevert truthy is not enough",
    extra: () => ({ canRevert: () => 1 as never }),
    steps: [{ revert: 0 }],
    results: [refused("This can't be undone now.")],
    reverted: [],
  },
  {
    name: "canRevert throwing refuses with the reason",
    extra: () => ({
      canRevert: () => {
        throw new Error("stock service down");
      },
    }),
    steps: [{ revert: 0 }],
    results: [refused("Undo refused: stock service down")],
    reverted: [],
  },
  {
    name: "canRevert may be async",
    extra: () => ({ canRevert: async () => "Changed since" }),
    steps: [{ revert: 0 }],
    results: [refused("Changed since")],
    reverted: [],
  },
  {
    name: "canRevert times out under stepTimeoutMs: refused, lock released",
    extra: () => ({ canRevert: never }),
    opts: { stepTimeoutMs: 5 },
    steps: [{ revert: 0 }, { revert: 0 }],
    results: [refused("Undo refused: timed out"), refused("Undo refused: timed out")],
    reverted: [],
    statuses: ["applied"],
  },
  {
    name: "revertAll stops at a refused record, newest first",
    extra: () => ({ canRevert: (r) => (r.target.id === eggs.id ? "Changed since" : true) }),
    inputs: [{ target: eggs }, { target: milk }],
    steps: [{ revert: "all" }],
    results: [refused("Changed since", 1)],
    reverted: [1],
  },
  {
    name: "canRevert is not called past reversibleUntil",
    extra: (log) => ({
      canRevert: () => {
        log.push("can");

        return true;
      },
    }),
    inputs: [{ reversibleUntil: 1001 }],
    steps: [{ tick: 10, revert: 0 }],
    results: [refused(LATE)],
    log: [],
  },
];

describe("undo limits: reversibleUntil and canRevert", () => {
  it.each(cases)("$name", async (c) => {
    const log: string[] = [];
    let clock = 1000;
    const ledger = newLedger({ now: () => clock, ...c.opts });
    const qty = spyHandler("reversible", c.extra?.(log));

    ledger.register("cart.setQty", qty);
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.register("history.read", { risk: "read" });
    ledger.startBatch("Reorder", agent);
    const records: ChangeRecord[] = [];

    for (const over of c.inputs ?? [{}]) {
      records.push(await ledger.record(input(over as Partial<RecordInput>)));
    }

    ledger.endBatch();

    if (c.until) {
      expect(records.map((r) => r.reversibleUntil)).toEqual(c.until);
      expect(ledger.export().map((r) => r.reversibleUntil)).toEqual(c.until);
    }

    const changes: number[] = [];
    const results: unknown[] = [];
    const seen = events(ledger, "change");
    const human = events(ledger, "human") as { kind: string; failed?: { reason: string } }[];

    for (const step of c.steps ?? []) {
      clock += step.tick ?? 0;
      seen.length = 0;
      results.push(step.revert === "all" ? await ledger.revertAll() : await ledger.revert(records[step.revert]!.id));
      changes.push(seen.length);
    }

    if (c.results) expect(results).toEqual(c.results);

    if (c.changes) expect(changes).toEqual(c.changes);

    if (c.reverted) expect(qty.reverted).toEqual(c.reverted.map((i) => records[i]!.id));

    if (c.statuses) expect(records.map((r) => ledger.get(r.id)!.status)).toEqual(c.statuses);

    if (c.failed) expect(human.filter((h) => h.kind === "revert-all").map((h) => h.failed?.reason)).toEqual(c.failed);

    if (c.log) expect(log).toEqual(c.log);
  });

  it("register throws on a negative or non-number undoForMs; record throws on a non-number reversibleUntil", async () => {
    const ledger = newLedger();
    expect(() => ledger.register("a", { risk: "reversible", apply() {}, revert() {}, undoForMs: -1 })).toThrow();
    expect(() =>
      ledger.register("b", { risk: "reversible", apply() {}, revert() {}, undoForMs: Number.NaN }),
    ).toThrow();
    ledger.register("c", { risk: "reversible", apply() {}, revert() {} });
    ledger.startBatch("x", agent);
    await expect(ledger.record(input({ action: "c", reversibleUntil: "soon" as never }))).rejects.toThrow();
    expect(ledger.current()).toEqual([]);
  });

  it("canRevert runs under the undo's lock: a second undo while it runs is refused as busy", async () => {
    let release!: (v: boolean) => void;
    const ledger = newLedger();

    ledger.register(
      "cart.setQty",
      spyHandler("reversible", {
        canRevert: () =>
          new Promise<boolean>((r) => {
            release = r;
          }),
      }),
    );
    ledger.startBatch("x", agent);
    const r = await ledger.record(input());
    const first = ledger.revert(r.id);
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: BUSY });
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: BUSY, reverted: 0 });
    release(false);
    expect((await first).ok).toBe(false);
    expect(ledger.get(r.id)!.status).toBe("applied");
  });
});
