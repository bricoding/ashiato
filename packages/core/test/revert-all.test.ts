import { describe, expect, it } from "vitest";
import { agent, input, newLedger, spyHandler } from "./helpers.js";
import type { ChangeRecord, HumanDetail, Ledger, LedgerOptions, RecordInput } from "../src/index.js";

const eggs = { id: "line-eggs", label: "Free-range eggs" };
const milk = { id: "line-milk", label: "Oat milk" };
const bread = { id: "line-bread", label: "Sourdough loaf" };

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

const status = (l: Ledger, id: string) => l.get(id)!.status;

describe("revertAll", () => {
  it("passes the site's own failure text through in the reason", async () => {
    const ledger = newLedger();
    ledger.register(
      "cart.setQty",
      spyHandler("reversible", { revert: () => Promise.reject(new Error("409 conflict")) }),
    );
    ledger.startBatch("x", agent);
    await ledger.record(input());
    ledger.endBatch();
    const res = await ledger.revertAll();
    expect(res).toMatchObject({ ok: false, reverted: 0 });
    expect(res.ok === false && res.reason).toContain("409 conflict");
  });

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
});
