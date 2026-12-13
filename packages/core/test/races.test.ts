import { describe, expect, it } from "vitest";
import { agent, confirmAsPerson, input, newLedger, spyHandler } from "./helpers.js";
import type { RecordInput } from "../src/index.js";

/** A handler step the test finishes by hand, so two person actions can overlap. */
function gate() {
  let open!: () => void;
  let fail!: (e: Error) => void;

  const promise = new Promise<void>((res, rej) => {
    open = res;
    fail = rej;
  });

  return { promise, open, fail };
}

const eggs = { id: "line-eggs", label: "Free-range eggs" };

const addInput = (): RecordInput =>
  input({ action: "cart.add", target: eggs, before: { qty: 0 }, after: { qty: 1 }, summary: "Added eggs" });

const orderInput = (target = { id: "order", label: "Order" }): RecordInput =>
  input({ action: "order.place", target, before: null, after: { total: 50 }, summary: "Place the order" });

describe("person actions that overlap", () => {
  it("undoing a create is refused while a later change its cascade can't reach stands (applied in a final batch)", async () => {
    const undo = spyHandler("reversible", { creates: true });
    const ledger = newLedger();
    ledger.register("cart.add", undo);
    ledger.register("cart.setQty", spyHandler());
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("one", agent);
    const a = await ledger.record(addInput());
    ledger.startBatch("two", agent);
    const q = await ledger.record(input({ target: eggs }));
    const o1 = await ledger.record(orderInput());
    expect(await confirmAsPerson(ledger, o1.id)).toEqual({ ok: true }); // batch two is final

    const res = await ledger.revert(a.id);
    expect(res.ok).toBe(false);
    expect(undo.reverted).toEqual([]);
    expect(ledger.get(a.id)!.status).toBe("applied");
    expect(ledger.get(q.id)!.status).toBe("applied");
  });
  it("an undo's lock leaves out batches where its cascade only declines: a confirm there goes ahead", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("one", agent);
    const a = await ledger.record(addInput());
    ledger.startBatch("two", agent);
    const held = await ledger.record(orderInput(eggs)); // pending on the created target: the cascade declines it
    const gift = await ledger.record(orderInput({ id: "gift", label: "Gift card" }));

    const reverting = ledger.revert(a.id);
    expect(await confirmAsPerson(ledger, gift.id)).toEqual({ ok: true });
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(held.id)!.status).toBe("declined");
  });
  it("an agent change cannot land in a batch once it is final, even from a listener reacting to the confirm", async () => {
    const ledger = newLedger();
    const qty = spyHandler();
    ledger.register("cart.setQty", qty);
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    let late: Promise<unknown> | undefined;
    ledger.addEventListener("change", (e) => {
      if ((e as CustomEvent).detail.status === "confirmed") late ??= ledger.record(input());
    });
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
    await expect(late).rejects.toThrow("This run is final");
    expect(qty.applied).toEqual([]);
  });
  it("decline and keep take no lock: declining a record a running undo would cascade to is safe", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    ledger.register("cart.setQty", spyHandler());
    const order = spyHandler("irreversible");
    ledger.register("order.place", order);
    ledger.startBatch("x", agent);
    const a = await ledger.record(addInput());
    const o = await ledger.record(orderInput(eggs));

    const flagged = await ledger.record(
      input({ target: { id: "line-milk", label: "Milk" }, flag: { reason: "judgment call" } }),
    );

    const reverting = ledger.revert(a.id);
    expect(ledger.decline(o.id)).toEqual({ ok: true });
    expect(ledger.keep(flagged.id)).toEqual({ ok: true });
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(o.id)).toMatchObject({ status: "declined", declinedBy: "person" });
    expect(order.applied).toEqual([]);
  });
});
