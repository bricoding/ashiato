import { describe, expect, it } from "vitest";
import { agent, confirmAsPerson, events, input, newLedger, spyHandler } from "./helpers.js";
import type { ChangeRecord, HumanDetail, Ledger, LedgerOptions, RecordInput } from "../src/index.js";

const eggs = { id: "line-eggs", label: "Free-range eggs" };
const milk = { id: "line-milk", label: "Oat milk" };
const bread = { id: "line-bread", label: "Sourdough loaf" };
const BUSY = "Another action on this is still running. Try again when it finishes.";

function setup(opts: LedgerOptions = {}, extra: { qtyRevert?: (r: ChangeRecord) => void | Promise<void> } = {}) {
  const ledger = newLedger(opts);
  const order: string[] = [];

  const add = spyHandler("reversible", {
    creates: true,
    revert: (r: { id: string }) => {
      order.push(r.id);
      add.reverted.push(r.id);
    },
  });

  const qty = spyHandler("reversible", {
    revert: async (r: ChangeRecord) => {
      await extra.qtyRevert?.(r);
      order.push(r.id);
      qty.reverted.push(r.id);
    },
  });

  const place = spyHandler("irreversible");
  ledger.register("cart.add", add);
  ledger.register("cart.setQty", qty);
  ledger.register("order.place", place);
  ledger.register("history.read", { risk: "read" });
  ledger.startBatch("Reorder my usual groceries", agent);

  return { ledger, add, qty, order };
}

const addInput = (target = eggs): RecordInput =>
  input({ action: "cart.add", target, before: { qty: 0 }, after: { qty: 1 }, summary: `Added ${target.label}` });

const qtyInput = (target = eggs): RecordInput => input({ target, summary: `${target.label}: 1 → 2` });

const orderInput = (target = { id: "order", label: "Order" }): RecordInput =>
  input({ action: "order.place", target, before: null, summary: "Place the order" });

const human = (l: Ledger) => events(l, "human") as HumanDetail[];
const status = (l: Ledger, id: string) => l.get(id)!.status;
const never = () => new Promise<never>(() => {});

describe("revertAll", () => {
  it("reverts every applied record of the latest batch, newest first, and counts them", async () => {
    const { ledger, order } = setup();
    const a = await ledger.record(addInput(eggs));
    const b = await ledger.record(qtyInput(milk));
    const c = await ledger.record(addInput(bread));
    await ledger.record({ action: "history.read", target: eggs, after: null, summary: "Read history" });
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: true, reverted: 3 });
    expect(order).toEqual([c.id, b.id, a.id]);

    for (const r of [a, b, c]) expect(ledger.get(r.id)).toMatchObject({ status: "reverted", revertedBy: "person" });
  });

  it("fires exactly one human event, revert-all, after every change event, with copies of the reverted records", async () => {
    const { ledger } = setup();
    const a = await ledger.record(addInput(eggs));
    const b = await ledger.record(qtyInput(milk));
    ledger.endBatch();
    const seen: string[] = [];
    let detail: HumanDetail | undefined;
    ledger.addEventListener("change", (e) => seen.push(`change:${(e as CustomEvent<ChangeRecord>).detail.status}`));
    ledger.addEventListener("human", (e) => {
      seen.push("human");
      detail = (e as CustomEvent<HumanDetail>).detail;
    });
    await ledger.revertAll();
    expect(seen.filter((s) => s === "human")).toHaveLength(1);
    expect(seen.at(-1)).toBe("human");
    expect(detail).toEqual({
      kind: "revert-all",
      batch: a.batch,
      records: [
        expect.objectContaining({ id: b.id, status: "reverted" }),
        expect.objectContaining({ id: a.id, status: "reverted" }),
      ],
    });

    if (detail?.kind !== "revert-all") throw new Error("wrong kind");
    detail.records[0]!.status = "applied";
    expect(status(ledger, b.id)).toBe("reverted");
  });

  it("defaults to the latest batch; { batch } names another", async () => {
    const { ledger } = setup();
    const old = await ledger.record(qtyInput(milk));
    ledger.startBatch("Again", agent);
    const latest = await ledger.record(qtyInput(bread));
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: true, reverted: 1 });
    expect(status(ledger, latest.id)).toBe("reverted");
    expect(status(ledger, old.id)).toBe("applied");
    expect(await ledger.revertAll({ batch: old.batch })).toEqual({ ok: true, reverted: 1 });
    expect(status(ledger, old.id)).toBe("reverted");
  });

  it("stops at the first failure: that record stays applied, the ones already reverted stay reverted", async () => {
    let failOn = "";

    const { ledger } = setup(
      {},
      {
        qtyRevert: (r) => {
          if (r.id === failOn) throw new Error("out of stock");
        },
      },
    );

    const a = await ledger.record(qtyInput(eggs));
    const b = await ledger.record(qtyInput(milk));
    const c = await ledger.record(qtyInput(bread));
    ledger.endBatch();
    failOn = b.id;
    const seen = human(ledger);
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: "Undo failed: out of stock", reverted: 1 });
    expect([status(ledger, a.id), status(ledger, b.id), status(ledger, c.id)]).toEqual([
      "applied",
      "applied",
      "reverted",
    ]);
    expect(seen).toEqual([
      {
        kind: "revert-all",
        batch: a.batch,
        records: [expect.objectContaining({ id: c.id })],
        failed: {
          record: expect.objectContaining({ id: b.id, status: "applied" }),
          reason: "Undo failed: out of stock",
        },
      },
    ]);
  });

  it("a failure on the first record reverts nothing and fires no human event", async () => {
    const { ledger } = setup(
      {},
      {
        qtyRevert: () => {
          throw new Error("nope");
        },
      },
    );

    const a = await ledger.record(qtyInput(eggs));
    ledger.endBatch();
    const seen = human(ledger);
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: "Undo failed: nope", reverted: 0 });
    expect(status(ledger, a.id)).toBe("applied");
    expect(seen).toEqual([]);
  });

  it("is refused, with a reason and no event, while the batch is running", async () => {
    const { ledger } = setup();
    const a = await ledger.record(qtyInput());
    const all = [...events(ledger, "change"), ...events(ledger, "human")];
    const res = await ledger.revertAll();
    expect(res).toEqual({
      ok: false,
      reason: "The agent is still working on this run. Try again when it finishes.",
      reverted: 0,
    });
    expect(status(ledger, a.id)).toBe("applied");
    expect(all).toEqual([]);
  });

  it("is refused when the batch is final", async () => {
    const { ledger } = setup();
    const a = await ledger.record(qtyInput());
    const o = await ledger.record(orderInput());
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
    const seen = human(ledger);
    expect(await ledger.revertAll()).toEqual({
      ok: false,
      reason: "This batch is final: an action in it was confirmed",
      reverted: 0,
    });
    expect(status(ledger, a.id)).toBe("applied");
    expect(seen).toEqual([]);
  });

  it("is refused when there is nothing to undo", async () => {
    const empty = newLedger();
    expect(await empty.revertAll()).toEqual({ ok: false, reason: "Nothing to undo", reverted: 0 });
    const { ledger } = setup();
    await ledger.record(orderInput());
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: "Nothing to undo", reverted: 0 });
    expect(await ledger.revertAll({ batch: "no-such-batch" })).toEqual({
      ok: false,
      reason: "Nothing to undo",
      reverted: 0,
    });
  });

  it("cascades as revert does: a pending record on a created target is declined, later batches included", async () => {
    const { ledger, qty } = setup();
    const add = await ledger.record(addInput(eggs));
    const o = await ledger.record(orderInput(eggs));
    ledger.startBatch("Later", agent);
    const later = await ledger.record(qtyInput(eggs));
    ledger.endBatch();
    expect(await ledger.revertAll({ batch: add.batch })).toEqual({ ok: true, reverted: 2 });
    expect(ledger.get(o.id)).toMatchObject({ status: "declined", declinedBy: "cascade" });
    expect(ledger.get(later.id)).toMatchObject({ status: "reverted", revertedBy: "cascade" });
    expect(qty.reverted).toEqual([]);
  });

  it("undoes each record once when a create and a later change on its target are in the batch", async () => {
    const { ledger, add } = setup();
    // Two creates on one target: undoing the newer one first cascades to nothing earlier; both are undone once.
    const a = await ledger.record(addInput(eggs));
    const b = await ledger.record(qtyInput(eggs));
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: true, reverted: 2 });
    expect(add.reverted).toEqual([a.id]);
    expect(ledger.get(b.id)).toMatchObject({ status: "reverted", revertedBy: "person" });
  });

  it("takes one lock: undos, confirms in the batch and a second revertAll are refused while it runs", async () => {
    let release!: () => void;

    const gate = new Promise<void>((r) => {
      release = r;
    });

    const { ledger } = setup({}, { qtyRevert: () => gate });
    const a = await ledger.record(qtyInput(eggs));
    const b = await ledger.record(qtyInput(milk));
    const o = await ledger.record(orderInput());
    ledger.endBatch();
    const running = ledger.revertAll();
    expect(await ledger.revert(a.id)).toEqual({ ok: false, reason: BUSY });
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: false, reason: BUSY });
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: BUSY, reverted: 0 });
    release();
    expect(await running).toEqual({ ok: true, reverted: 2 });
    expect([status(ledger, a.id), status(ledger, b.id), status(ledger, o.id)]).toEqual([
      "reverted",
      "reverted",
      "pending",
    ]);
  });

  it("does not block a step outside what it covers", async () => {
    let release!: () => void;

    const gate = new Promise<void>((r) => {
      release = r;
    });

    const { ledger } = setup({}, { qtyRevert: (r) => (r.target.id === "line-eggs" ? gate : undefined) });
    const other = await ledger.record(qtyInput(milk));
    ledger.startBatch("Later", agent);
    await ledger.record(qtyInput(eggs));
    ledger.endBatch();
    const running = ledger.revertAll();
    expect(await ledger.revert(other.id)).toEqual({ ok: true });
    release();
    expect(await running).toEqual({ ok: true, reverted: 1 });
  });

  it("applies stepTimeoutMs per handler step: a hung undo stops it and releases the lock", async () => {
    let hang = true;
    const { ledger } = setup({ stepTimeoutMs: 5 }, { qtyRevert: () => (hang ? never() : undefined) });
    const a = await ledger.record(qtyInput(eggs));
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: "Undo failed: timed out", reverted: 0 });
    expect(status(ledger, a.id)).toBe("applied");
    hang = false;
    expect(await ledger.revertAll()).toEqual({ ok: true, reverted: 1 });
  });
});
