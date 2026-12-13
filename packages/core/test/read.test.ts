import { describe, expect, it } from "vitest";
import { agent, confirmAsPerson, events, input, newLedger, spyHandler } from "./helpers.js";

function setup() {
  const ledger = newLedger();
  ledger.register("cart.setQty", spyHandler());
  ledger.register("order.place", spyHandler("irreversible"));
  ledger.register("history.read", { risk: "read" });
  ledger.startBatch("Reorder my usual groceries", agent);

  return ledger;
}

const orderInput = () => input({ action: "order.place", before: null });

describe("reading the ledger", () => {
  it("current is the latest batch, in record order", async () => {
    const ledger = setup();
    await ledger.record(input());
    ledger.startBatch("Again", agent);
    const a = await ledger.record(input());
    const b = await ledger.record(input());
    ledger.endBatch();
    expect(ledger.current().map((r) => r.id)).toEqual([a.id, b.id]);
  });

  it("returned records are copies, handlers and events included", async () => {
    const ledger = setup();
    ledger.addEventListener("change", (e) => {
      (e as CustomEvent).detail.status = "confirmed";
    });
    const r = await ledger.record(input());
    r.status = "confirmed";
    ledger.current()[0]!.status = "confirmed";
    ledger.get(r.id)!.status = "confirmed";
    ledger.export({ redact: (x) => x })[0]!.status = "confirmed";
    expect(ledger.get(r.id)!.status).toBe("applied");
  });

  it("summary counts", async () => {
    const ledger = setup();
    await ledger.record(input({ action: "history.read", before: null }));
    await ledger.record(input());
    await ledger.record(input({ flag: { reason: "Oat milk was out of stock" } }));
    const a = await ledger.record(input()); // the newest change on the target: undoable first
    await ledger.record({ ...orderInput(), flag: { reason: "Price went up 40%" } });
    await ledger.revert(a.id);
    expect(ledger.summary()).toEqual({
      applied: 2,
      reverted: 1,
      flagged: 2,
      reads: 1,
      pending: 1,
      confirmed: 0,
      declined: 0,
      failed: 0,
      expired: 0,
      total: 3,
      final: false,
    });
  });

  it("summary is final after a confirm", async () => {
    const ledger = setup();
    await ledger.record(input());
    const o = await ledger.record(orderInput());
    await confirmAsPerson(ledger, o.id);
    expect(ledger.summary().final).toBe(true);
  });

  it("export keeps only allowed fields by default", async () => {
    const ledger = setup();
    await ledger.record(
      input({ beforeText: "1 dozen", afterText: "2 dozen", refs: [{ kind: "ap2-mandate", id: "m-1" }] }),
    );
    const [r] = ledger.export();

    for (const key of ["before", "after", "refs"]) expect(r).not.toHaveProperty(key);
    expect(r!.actor).not.toHaveProperty("operator");
    expect(r).toMatchObject({
      summary: "Eggs: 1 → 2 dozen",
      beforeText: "1 dozen",
      afterText: "2 dozen",
      target: { label: "Free-range eggs" },
    });
  });

  it("export raw keeps values", async () => {
    const ledger = setup();
    await ledger.record(input());
    expect(ledger.export({ redact: (r) => r })[0]).toMatchObject({ before: { qty: 1 }, after: { qty: 2 } });
  });

  it("export a named batch", async () => {
    const ledger = setup();
    const first = ledger.batch!.id;
    const a = await ledger.record(input());
    ledger.startBatch("Again", agent);
    await ledger.record(input());
    expect(ledger.export({ batch: first }).map((r) => r.id)).toEqual([a.id]);
  });

  it("setActive fires active with the target, and with null", () => {
    const ledger = setup();
    const seen = events(ledger, "active");
    ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
    ledger.setActive(null);
    expect(seen).toEqual([{ id: "line-eggs", label: "Free-range eggs" }, null]);
  });
});
