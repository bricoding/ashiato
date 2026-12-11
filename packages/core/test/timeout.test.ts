import { describe, expect, it } from "vitest";
import { agent, confirmAsPerson, events, input, newLedger, spyHandler } from "./helpers.js";
import type { RecordInput } from "../src/index.js";

const never = () => new Promise<never>(() => {});
const eggs = { id: "line-eggs", label: "Free-range eggs" };

const addInput = (): RecordInput =>
  input({ action: "cart.add", target: eggs, before: { qty: 0 }, after: { qty: 1 }, summary: "Added eggs" });

const orderInput = (target = { id: "order", label: "Order" }): RecordInput =>
  input({ action: "order.place", target, before: null, after: { total: 50 }, summary: "Place the order" });

describe("a step that never settles", () => {
  it("without stepTimeoutMs, a hung verify holds its lock: the batch stays blocked", async () => {
    const ledger = newLedger({ verify: never });
    ledger.register("cart.setQty", spyHandler());
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const q = await ledger.record(input());
    const o = await ledger.record(orderInput());
    void confirmAsPerson(ledger, o.id);
    await Promise.resolve();
    expect(ledger.get(o.id)!.status).toBe("confirming");
    expect(await ledger.revert(q.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/still running/) });
  });

  it("a timed-out verify is refused, leaves the record as it was, and releases its batch", async () => {
    const ledger = newLedger({ verify: never, stepTimeoutMs: 5 });
    const order = spyHandler("irreversible");
    ledger.register("cart.setQty", spyHandler());
    ledger.register("order.place", order);
    ledger.startBatch("x", agent);
    const q = await ledger.record(input());
    const o = await ledger.record(orderInput());
    const human = events(ledger, "human");

    // Not "failed": that would tell the agent the person confirmed. Nobody knows yet whether the proof was good.
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: false, reason: "Verification timed out. Try again." });
    expect(ledger.get(o.id)!.status).toBe("pending");
    expect(ledger.get(o.id)!.error).toBeUndefined();
    expect(order.applied).toEqual([]);
    expect(human).toEqual([]);
    expect(await ledger.revert(q.id)).toEqual({ ok: true });
    expect(await ledger.record(input({ target: eggs }))).toMatchObject({ status: "applied" });
    expect(ledger.decline(o.id)).toEqual({ ok: true });
  });

  it("a timed-out apply at confirm leaves the record failed, and it can be retried", async () => {
    let hang = true;
    const ledger = newLedger({ stepTimeoutMs: 5 });
    const order = spyHandler("irreversible", { apply: () => (hang ? never() : undefined) });
    ledger.register("order.place", order);
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: false, reason: "The action failed: timed out" });
    expect(ledger.get(o.id)).toMatchObject({ status: "failed", error: "timed out" });
    hang = false;
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
  });

  it("a timed-out undo is refused, leaves the record applied, and releases its lock", async () => {
    const ledger = newLedger({ stepTimeoutMs: 5 });
    ledger.register("cart.setQty", spyHandler("reversible", { revert: never }));
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const q = await ledger.record(input());
    const o = await ledger.record(orderInput());
    const human = events(ledger, "human");
    expect(await ledger.revert(q.id)).toEqual({ ok: false, reason: "Undo failed: timed out" });
    expect(ledger.get(q.id)!.status).toBe("applied");
    expect(human).toEqual([]);
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
  });

  it("a timed-out undo of a create releases its cascade", async () => {
    const ledger = newLedger({ stepTimeoutMs: 5 });
    ledger.register("cart.add", spyHandler("reversible", { creates: true, revert: never }));
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("one", agent);
    const a = await ledger.record(addInput());
    ledger.startBatch("two", agent);
    const o = await ledger.record(orderInput(eggs));
    expect(await ledger.revert(a.id)).toEqual({ ok: false, reason: "Undo failed: timed out" });
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
  });

  it("a timed-out agent apply throws, stores nothing, and releases its batch, even after endBatch()", async () => {
    let hang = false;
    const ledger = newLedger({ stepTimeoutMs: 5 });
    ledger.register("cart.setQty", spyHandler("reversible", { apply: () => (hang ? never() : undefined) }));
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    hang = true;
    const recording = ledger.record(input());
    ledger.endBatch();
    expect(await confirmAsPerson(ledger, o.id)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/still running/),
    });
    await expect(recording).rejects.toThrow("timed out");
    expect(ledger.current().map((r) => r.id)).toEqual([o.id]);
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
  });

  it("stepTimeoutMs must be a positive number", () => {
    expect(() => newLedger({ stepTimeoutMs: 0 })).toThrow("stepTimeoutMs");
    expect(() => newLedger({ stepTimeoutMs: Number.NaN })).toThrow("stepTimeoutMs");
  });
});
