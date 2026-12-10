import { describe, expect, it } from "vitest";
import { agent, input, newLedger, spyHandler } from "./helpers.js";

describe("register()", () => {
  it("refuses a second registration of the same action", () => {
    const ledger = newLedger();
    ledger.register("order.place", spyHandler("irreversible"));
    expect(() => ledger.register("order.place", spyHandler("irreversible"))).toThrow(
      'Action "order.place" is already registered',
    );
  });

  it("needs a valid risk and the handlers that risk requires", () => {
    const ledger = newLedger();
    expect(() => ledger.register("a", { risk: "safe" as never })).toThrow('Action "a" needs a risk');
    expect(() => ledger.register("b", { risk: "irreversible" })).toThrow('Action "b" needs apply()');
    expect(() => ledger.register("c", { risk: "reversible", apply() {} })).toThrow(
      'Action "c" is reversible and needs revert()',
    );
    expect(() => ledger.register("d", { risk: "read" })).not.toThrow();
  });

  it("a later change to the handler object does not change what runs", async () => {
    const ledger = newLedger();
    const h = spyHandler("reversible");
    ledger.register("cart.setQty", h);
    let hijacked = false;
    h.apply = () => {
      hijacked = true;
    };

    ledger.startBatch("x", agent);
    await ledger.record(input());
    expect(hijacked).toBe(false);
  });
});

describe("risk is the site's, not the agent's", () => {
  it("a call cannot lower the registered risk", async () => {
    const ledger = newLedger();
    const h = spyHandler("irreversible");
    ledger.register("order.place", h);
    ledger.startBatch("x", agent);
    const r = await ledger.record(input({ action: "order.place", risk: "read", before: { fake: true } }));
    expect(r).toMatchObject({ risk: "irreversible", status: "pending" });
    expect(h.applied).toEqual([]);
  });

  it("a call can raise it", async () => {
    const ledger = newLedger();
    ledger.register("cart.setQty", spyHandler("reversible"));
    ledger.startBatch("x", agent);
    expect((await ledger.record(input({ risk: "irreversible" }))).status).toBe("pending");
  });

  it("escalate raises risk for a specific call", async () => {
    const ledger = newLedger();
    ledger.register(
      "transfer.edit",
      spyHandler("reversible", {
        escalate: (i) => ((i.after as { amount: number }).amount >= 1000 ? "irreversible" : undefined),
      }),
    );
    ledger.startBatch("x", agent);
    expect((await ledger.record(input({ action: "transfer.edit", after: { amount: 50 } }))).status).toBe("applied");
    expect((await ledger.record(input({ action: "transfer.edit", after: { amount: 5000 } }))).status).toBe("pending");
  });

  it("an unknown risk on a call throws", async () => {
    const ledger = newLedger();
    ledger.register("cart.setQty", spyHandler());
    ledger.startBatch("x", agent);
    await expect(ledger.record(input({ risk: "safe" as never }))).rejects.toThrow('Unknown risk "safe"');
  });

  it("describe gives site-written display text", async () => {
    const ledger = newLedger();
    ledger.register(
      "cart.setQty",
      spyHandler("reversible", {
        describe: (i) => ({ summary: `Quantity set to ${(i.after as { qty: number }).qty}` }),
      }),
    );
    ledger.startBatch("x", agent);
    const r = await ledger.record(input({ summary: "Agent says: all done!" }));
    expect(r.summary).toBe("Quantity set to 2");
  });
});
