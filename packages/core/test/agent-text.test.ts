import { describe, expect, it } from "vitest";
import { agentText } from "../src/agent-text.js";
import type { Summary } from "../src/index.js";
import { agent, confirmAsPerson, input, newLedger, spyHandler } from "./helpers.js";

const base: Summary = {
  applied: 2,
  reverted: 0,
  flagged: 0,
  reads: 0,
  pending: 0,
  confirmed: 0,
  declined: 0,
  failed: 0,
  expired: 0,
  total: 2,
  final: false,
};

const PENDING = "Do not report this as done.";

describe("agentText", () => {
  it("applied only", () => {
    expect(agentText(base)).toBe("2 change(s) applied; the person can undo any of them.");
  });
  it("final batch does not promise undo", () => {
    expect(agentText({ ...base, final: true })).toBe("2 change(s) applied. They are final.");
  });
  it("nothing applied", () => {
    expect(agentText({ ...base, applied: 0, total: 0 })).toBe("No changes applied.");
  });
  it("flagged", () => {
    expect(agentText({ ...base, flagged: 1 })).toContain("1 flagged for review.");
  });
  it("reverted", () => {
    expect(agentText({ ...base, reverted: 1 })).toContain(
      "1 change(s) undone by the person. Do not report them as done.",
    );
  });
  it("pending", () => {
    expect(agentText({ ...base, pending: 1 })).toContain(
      " 1 action(s) waiting for the person to confirm on the site. Do not report this as done.",
    );
  });
  it("confirmed, failed, expired, declined", () => {
    const t = agentText({ ...base, confirmed: 1, failed: 1, expired: 1, declined: 1 });
    expect(t).toContain("1 action(s) confirmed.");
    expect(t).toContain("1 action(s) failed after the person confirmed and did not happen.");
    expect(t).toContain("1 action(s) expired before the person confirmed.");
    expect(t).toContain("1 action(s) declined by the person. Do not retry without asking.");
  });
  it("never says done for pending work", () => {
    for (const s of [
      { ...base, pending: 1 },
      { ...base, pending: 3, flagged: 1 },
      { ...base, applied: 0, total: 0, pending: 1 },
    ]) {
      const t = agentText(s);
      expect(t).toContain(PENDING);
      expect(t.replaceAll(/Do not report (this|them) as done\./g, "")).not.toMatch(/\b(done|placed|completed)\b/i);
    }
  });
});

describe("toAgentText on real ledger states", () => {
  it("tracks a run through undo and confirm", async () => {
    const ledger = newLedger();
    ledger.register("cart.setQty", spyHandler());
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    await ledger.record(input());
    const a = await ledger.record(input()); // the newer change on the target: undoable first
    const o = await ledger.record(input({ action: "order.place", before: null }));
    expect(ledger.toAgentText()).toBe(
      "2 change(s) applied; the person can undo any of them. 1 action(s) waiting for the person to confirm on the site. Do not report this as done.",
    );
    await ledger.revert(a.id);
    await confirmAsPerson(ledger, o.id);
    expect(ledger.toAgentText()).toBe(
      "1 change(s) applied. They are final. 1 change(s) undone by the person. Do not report them as done. 1 action(s) confirmed.",
    );
  });
});
