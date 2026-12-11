import { describe, expect, it } from "vitest";
import { agent, confirmAsPerson, events, input, newLedger, spyHandler } from "./helpers.js";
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

const BUSY = { ok: false, reason: "Another action on this is still running. Try again when it finishes." };

describe("person actions that overlap", () => {
  it("a confirm cannot finish a batch while an undo in it is still running", async () => {
    const ledger = newLedger();
    const undo = gate();
    ledger.register("cart.setQty", spyHandler("reversible", { revert: () => undo.promise }));
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const q = await ledger.record(input());
    const o = await ledger.record(orderInput());

    const reverting = ledger.revert(q.id);
    const seen = events(ledger, "change");
    expect(await confirmAsPerson(ledger, o.id)).toEqual(BUSY);
    expect(seen).toEqual([]);
    expect(ledger.get(o.id)!.status).toBe("pending");

    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
  });

  it("an undo cannot start in a batch while a confirm in it is still running", async () => {
    const apply = gate();
    const ledger = newLedger();
    const qty = spyHandler("reversible");
    ledger.register("cart.setQty", qty);
    ledger.register("order.place", spyHandler("irreversible", { apply: () => apply.promise }));
    ledger.startBatch("x", agent);
    const q = await ledger.record(input());
    const o = await ledger.record(orderInput());

    const confirming = confirmAsPerson(ledger, o.id);
    await Promise.resolve();
    expect(ledger.get(o.id)!.status).toBe("confirming");
    const seen = events(ledger, "change");
    expect(await ledger.revert(q.id)).toEqual(BUSY);
    expect(seen).toEqual([]);
    expect(qty.reverted).toEqual([]);

    apply.open();
    expect(await confirming).toEqual({ ok: true });
    expect(ledger.get(q.id)!.status).toBe("applied");
    expect(await ledger.revert(q.id)).toMatchObject({ ok: false });
  });

  it("a later action on a created target cannot be confirmed while the create is being undone", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    const order = spyHandler("irreversible");
    ledger.register("order.place", order);
    ledger.startBatch("one", agent);
    const a = await ledger.record(addInput());
    ledger.startBatch("two", agent);
    const o = await ledger.record(orderInput(eggs));

    const reverting = ledger.revert(a.id);
    expect(await confirmAsPerson(ledger, o.id)).toEqual(BUSY);
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(o.id)).toMatchObject({ status: "declined", declinedBy: "cascade" });
    expect(order.applied).toEqual([]);
  });

  it("a create cannot be undone while a later action on its target is being confirmed", async () => {
    const apply = gate();
    const ledger = newLedger();
    const add = spyHandler("reversible", { creates: true });
    ledger.register("cart.add", add);
    ledger.register("order.place", spyHandler("irreversible", { apply: () => apply.promise }));
    ledger.startBatch("one", agent);
    const a = await ledger.record(addInput());
    ledger.startBatch("two", agent);
    const o = await ledger.record(orderInput(eggs));

    const confirming = confirmAsPerson(ledger, o.id);
    await Promise.resolve();
    expect(await ledger.revert(a.id)).toEqual(BUSY);
    expect(add.reverted).toEqual([]);
    apply.open();
    expect(await confirming).toEqual({ ok: true });
  });

  it("a later edit cannot be undone on its own while its create is being undone", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    const qty = spyHandler("reversible");
    ledger.register("cart.setQty", qty);
    ledger.startBatch("x", agent);
    const a = await ledger.record(addInput());
    const q = await ledger.record(input({ target: eggs }));

    const reverting = ledger.revert(a.id);
    expect(await ledger.revert(q.id)).toEqual(BUSY);
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(q.id)).toMatchObject({ status: "reverted", revertedBy: "cascade" });
    expect(qty.reverted).toEqual([]);
  });

  it("a create cannot be undone while a later edit on its target is being undone", async () => {
    const undo = gate();
    const ledger = newLedger();
    const add = spyHandler("reversible", { creates: true });
    ledger.register("cart.add", add);
    ledger.register("cart.setQty", spyHandler("reversible", { revert: () => undo.promise }));
    ledger.startBatch("x", agent);
    const a = await ledger.record(addInput());
    const q = await ledger.record(input({ target: eggs }));

    const reverting = ledger.revert(q.id);
    expect(await ledger.revert(a.id)).toEqual(BUSY);
    expect(add.reverted).toEqual([]);
    undo.fail(new Error("offline"));
    expect(await reverting).toMatchObject({ ok: false });
    expect(await ledger.revert(a.id)).toEqual({ ok: true });
    expect(ledger.get(q.id)).toMatchObject({ status: "reverted", revertedBy: "cascade" });
  });

  it("an undo's cascade covers the records that existed when it started, not ones recorded during it", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    ledger.register(
      "cart.setQty",
      spyHandler("reversible", {
        revert: () => {
          throw new Error("offline");
        },
      }),
    );
    ledger.startBatch("x", agent);
    const a = await ledger.record(addInput());
    const before = await ledger.record(input({ target: eggs }));

    const reverting = ledger.revert(a.id);
    const during = await ledger.record(input({ target: eggs }));
    // Not covered by the running undo, so it can be undone on its own; here that undo fails.
    expect(await ledger.revert(during.id)).toMatchObject({ ok: false, reason: "Undo failed: offline" });
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(before.id)).toMatchObject({ status: "reverted", revertedBy: "cascade" });
    expect(ledger.get(during.id)!.status).toBe("applied");
  });

  it("an agent change cannot be applied in a batch while a confirm in it is still running", async () => {
    const apply = gate();
    const ledger = newLedger();
    const qty = spyHandler("reversible");
    ledger.register("cart.setQty", qty);
    ledger.register("order.place", spyHandler("irreversible", { apply: () => apply.promise }));
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());

    const confirming = confirmAsPerson(ledger, o.id);
    await Promise.resolve();
    await expect(ledger.record(input())).rejects.toThrow("The person is confirming an action in this run");
    expect(qty.applied).toEqual([]);
    expect(ledger.current().map((r) => r.id)).toEqual([o.id]);
    apply.open();
    expect(await confirming).toEqual({ ok: true });
  });

  it("a confirm cannot finish a batch while an agent change in it is still being applied", async () => {
    const apply = gate();
    const ledger = newLedger();
    ledger.register("cart.setQty", spyHandler("reversible", { apply: () => apply.promise }));
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    const recording = ledger.record(input());

    expect(await confirmAsPerson(ledger, o.id)).toEqual(BUSY);
    apply.open();
    const q = await recording;
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
    expect(ledger.get(q.id)!.status).toBe("applied");
  });

  it("an undo's lock covers every batch its cascade reaches: a confirm there waits", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    ledger.register("cart.setQty", spyHandler());
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("one", agent);
    const a = await ledger.record(addInput());
    ledger.startBatch("two", agent);
    const q = await ledger.record(input({ target: eggs }));
    const o = await ledger.record(orderInput()); // another target, same batch as q

    const reverting = ledger.revert(a.id);
    expect(await confirmAsPerson(ledger, o.id)).toEqual(BUSY);
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(q.id)).toMatchObject({ status: "reverted", revertedBy: "cascade" });
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
  });

  it("an undo's lock leaves out records its cascade can no longer change (applied in a final batch)", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    ledger.register("cart.setQty", spyHandler());
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("one", agent);
    const a = await ledger.record(addInput());
    ledger.startBatch("two", agent);
    const q = await ledger.record(input({ target: eggs }));
    const o1 = await ledger.record(orderInput());
    const o2 = await ledger.record(orderInput({ id: "gift", label: "Gift card" }));
    expect(await confirmAsPerson(ledger, o1.id)).toEqual({ ok: true }); // batch two is final

    const reverting = ledger.revert(a.id);
    expect(await confirmAsPerson(ledger, o2.id)).toEqual({ ok: true });
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(q.id)!.status).toBe("applied");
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

  it("a confirm's own apply cannot record a follow-up change in its batch (it is about to be final)", async () => {
    const ledger = newLedger();
    let inner: unknown;
    ledger.register("cart.setQty", spyHandler());
    ledger.register(
      "order.place",
      spyHandler("irreversible", {
        async apply() {
          try {
            await ledger.record(input());
          } catch (e) {
            inner = e;
          }
        },
      }),
    );
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
    expect(String(inner)).toMatch("The person is confirming an action in this run");
  });

  it("decline and keep take no lock: declining a record a running undo would cascade to is safe", async () => {
    const undo = gate();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: () => undo.promise }));
    const order = spyHandler("irreversible");
    ledger.register("order.place", order);
    ledger.startBatch("x", agent);
    const a = await ledger.record(addInput());
    const o = await ledger.record(orderInput(eggs));
    const reverting = ledger.revert(a.id);
    expect(ledger.decline(o.id)).toEqual({ ok: true });
    undo.open();
    expect(await reverting).toEqual({ ok: true });
    expect(ledger.get(o.id)).toMatchObject({ status: "declined", declinedBy: "person" });
    expect(order.applied).toEqual([]);
  });
});
