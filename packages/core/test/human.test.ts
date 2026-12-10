import { describe, expect, it } from "vitest";
import { agent, confirmAsPerson, events, input, newLedger, spyHandler } from "./helpers.js";
import type { Ledger, RecordInput } from "../src/index.js";

const eggs = { id: "line-eggs", label: "Free-range eggs" };
const bread = { id: "line-bread", label: "Sourdough loaf" };

function setup() {
  const ledger = newLedger();
  const add = spyHandler("reversible", { creates: true });
  const qty = spyHandler("reversible");
  const order = spyHandler("irreversible");
  ledger.register("cart.add", add);
  ledger.register("cart.setQty", qty);
  ledger.register("order.place", order);
  ledger.startBatch("Reorder my usual groceries", agent);

  return { ledger, add, qty, order };
}

const kinds = (ledger: Ledger) => events(ledger, "human") as { kind: string }[];

const addInput = (target = eggs): RecordInput =>
  input({ action: "cart.add", target, before: { qty: 0 }, after: { qty: 1 }, summary: `Added ${target.label}` });

const orderInput = (target = { id: "order", label: "Order" }): RecordInput =>
  input({ action: "order.place", target, before: null, summary: "Place the order" });

const status = (l: Ledger, id: string) => l.get(id)!.status;

describe("revert", () => {
  it("reverts an applied record", async () => {
    const { ledger, qty } = setup();
    const seen = kinds(ledger);
    const r = await ledger.record(input());
    expect(await ledger.revert(r.id)).toEqual({ ok: true });
    expect(qty.reverted).toEqual([r.id]);
    expect(ledger.get(r.id)).toMatchObject({ status: "reverted", revertedBy: "person" });
    expect(seen.map((e) => e.kind)).toEqual(["revert"]);
  });

  it("refuses a second revert and fires nothing", async () => {
    const { ledger } = setup();
    const r = await ledger.record(input());
    await ledger.revert(r.id);
    const human = events(ledger, "human");
    const change = events(ledger, "change");
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: "Cannot revert a record that is reverted" });
    expect([human, change]).toEqual([[], []]);
  });

  it("a revert handler that fails leaves the record applied and returns a reason", async () => {
    const ledger = newLedger();
    ledger.register("a", {
      risk: "reversible",
      apply() {},
      async revert() {
        throw new Error("409 conflict");
      },
    });
    ledger.startBatch("x", agent);
    const r = await ledger.record(input({ action: "a" }));
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: "Undo failed: 409 conflict" });
    expect(status(ledger, r.id)).toBe("applied");
  });

  it("refuses a revert while one is in progress", async () => {
    const ledger = newLedger();
    let release!: () => void;
    ledger.register("a", {
      risk: "reversible",
      apply() {},
      revert: () =>
        new Promise<void>((res) => {
          release = res;
        }),
    });
    ledger.startBatch("x", agent);
    const r = await ledger.record(input({ action: "a" }));
    const first = ledger.revert(r.id);
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: "Cannot revert a record that is reverting" });
    release();
    expect(await first).toEqual({ ok: true });
  });

  it("cascades from a creating action to later edits on the same target", async () => {
    const { ledger, add, qty } = setup();
    const seen = kinds(ledger);
    const a = await ledger.record(addInput());
    const q = await ledger.record(input());
    const b = await ledger.record(addInput(bread));
    await ledger.revert(a.id);
    expect(ledger.get(q.id)).toMatchObject({ status: "reverted", revertedBy: "cascade" });
    expect(qty.reverted).toEqual([]);
    expect(add.reverted).toEqual([a.id]);
    expect(status(ledger, b.id)).toBe("applied");
    expect(seen).toHaveLength(1);
  });

  it("cascade declines later pending actions on the same target", async () => {
    const { ledger, order } = setup();
    const payee = { id: "payee-9", label: "J. Smith" };
    const p = await ledger.record(addInput(payee));
    const t = await ledger.record(orderInput(payee));
    await ledger.revert(p.id);
    expect(ledger.get(t.id)).toMatchObject({ status: "declined", declinedBy: "cascade" });
    expect((await confirmAsPerson(ledger, t.id)).ok).toBe(false);
    expect(order.applied).toEqual([]);
  });

  it("no cascade from a non-creating action, or to earlier records", async () => {
    const { ledger } = setup();
    const before = await ledger.record(input());
    const a = await ledger.record(addInput());
    const q = await ledger.record(input());
    await ledger.revert(q.id);
    expect(status(ledger, a.id)).toBe("applied");
    await ledger.revert(a.id);
    expect(status(ledger, before.id)).toBe("applied");
  });

  it("listeners see the cascade finished", async () => {
    const { ledger } = setup();
    const a = await ledger.record(addInput());
    const q = await ledger.record(input());
    let seenQ: string | undefined;
    ledger.addEventListener("change", (e) => {
      if ((e as CustomEvent).detail.id === a.id) seenQ = ledger.get(q.id)!.status;
    });
    await ledger.revert(a.id);
    expect(seenQ).toBe("reverted");
  });
});

describe("keep", () => {
  it("marks a flagged record reviewed, once", async () => {
    const { ledger } = setup();
    const seen = kinds(ledger);
    const r = await ledger.record(input({ flag: { reason: "Oat milk was out of stock" } }));
    expect(ledger.keep(r.id)).toEqual({ ok: true });
    expect(ledger.keep(r.id)).toEqual({ ok: false, reason: "Already kept" });
    expect(ledger.get(r.id)).toMatchObject({ reviewed: true, status: "applied" });
    expect(seen).toHaveLength(1);
  });

  it("refuses records that are not flagged or not applied", async () => {
    const { ledger } = setup();
    const plain = await ledger.record(input());
    const o = await ledger.record(orderInput());
    expect(ledger.keep(plain.id)).toEqual({ ok: false, reason: "Cannot keep a record that is not flagged" });
    expect(ledger.keep(o.id)).toEqual({ ok: false, reason: "Cannot keep a record that is pending" });
  });
});

describe("decline", () => {
  it("declines a pending record without applying it, once", async () => {
    const { ledger, order } = setup();
    const seen = kinds(ledger);
    const o = await ledger.record(orderInput());
    expect(ledger.decline(o.id)).toEqual({ ok: true });
    expect(ledger.get(o.id)).toMatchObject({ status: "declined", declinedBy: "person" });
    expect(ledger.decline(o.id)).toEqual({ ok: false, reason: "Cannot decline a record that is declined" });
    expect(order.applied).toEqual([]);
    expect(seen).toHaveLength(1);
  });
});

describe("batches and the person's decisions", () => {
  it("a new run keeps earlier pending work in view and decidable", async () => {
    const { ledger } = setup();
    const o = await ledger.record(orderInput());
    const q = await ledger.record(input());
    ledger.startBatch("anything", agent);
    expect(ledger.current().map((r) => r.id)).toEqual([o.id]);
    expect(ledger.toAgentText()).toContain("waiting for the person");
    expect(await ledger.revert(q.id)).toEqual({ ok: true });
    expect(ledger.decline(o.id)).toEqual({ ok: true });
  });

  it("refusals fire no events", async () => {
    const { ledger } = setup();
    const o = await ledger.record(orderInput());
    const r = await ledger.record(input());
    const human = events(ledger, "human");
    const change = events(ledger, "change");
    ledger.keep(r.id);
    ledger.keep(o.id);
    ledger.decline(r.id);
    await ledger.revert(o.id);
    await ledger.confirm(o.id, "guess");
    ledger.keep("zz");
    expect([human, change]).toEqual([[], []]);
  });

  it("refuses unknown ids for every action", async () => {
    const { ledger } = setup();
    const no = { ok: false, reason: "No such record" };
    expect(await ledger.revert("zz")).toEqual(no);
    expect(ledger.keep("zz")).toEqual(no);
    expect(ledger.challenge("zz")).toEqual(no);
    expect(await ledger.confirm("zz", "x")).toEqual(no);
    expect(ledger.decline("zz")).toEqual(no);
  });
});
