import { describe, expect, it } from "vitest";
import { PROOF, agent, confirmAsPerson, events, input, newLedger, spyHandler } from "./helpers.js";
import { canonical } from "../src/content.js";
import { Ledger } from "../src/index.js";

const orderInput = () =>
  input({
    action: "order.place",
    target: { id: "order", label: "Order" },
    before: null,
    after: { total: 50 },
    summary: "Place the order",
  });

function setup(opts = {}) {
  const ledger = newLedger(opts);
  const order = spyHandler("irreversible");
  ledger.register("order.place", order);
  ledger.register("cart.setQty", spyHandler());
  ledger.startBatch("x", agent);

  return { ledger, order };
}

const NEEDS = { ok: false, reason: "This action needs the person to verify on the site." };

describe("confirm needs the person", () => {
  it("is refused without a verifier, even with a challenge", async () => {
    const ledger = new Ledger();
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    ledger.challenge(o.id);
    expect(await ledger.confirm(o.id, PROOF)).toEqual({
      ok: false,
      reason: "No verifier configured: this ledger cannot confirm.",
    });
  });

  it("is refused without a challenge, and does not reveal the status", async () => {
    const { ledger, order } = setup();
    const o = await ledger.record(orderInput());
    expect(await ledger.confirm(o.id, PROOF)).toEqual(NEEDS);
    expect(order.applied).toEqual([]);
  });

  it("is refused when the proof does not verify", async () => {
    const { ledger, order } = setup();
    const o = await ledger.record(orderInput());

    for (const proof of ["user-verification", "", undefined, { verifiedBy: "user-verification" }]) {
      ledger.challenge(o.id);
      expect(await ledger.confirm(o.id, proof)).toEqual(NEEDS);
    }

    expect(ledger.get(o.id)!.status).toBe("pending");
    expect(order.applied).toEqual([]);
  });

  it("applies with a verified proof, and ends the batch", async () => {
    const { ledger, order } = setup();
    const human = events(ledger, "human") as { kind: string }[];
    const o = await ledger.record(orderInput());
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
    expect(order.applied).toEqual([o.id]);
    expect(ledger.get(o.id)!.status).toBe("confirmed");
    expect(human.map((e) => e.kind)).toEqual(["confirm"]);
    expect(ledger.batch!.running).toBe(false);
    await expect(ledger.record(input())).rejects.toThrow("startBatch() before record()");
  });

  it("the challenge binds the exact content and is single use", async () => {
    const seen: unknown[] = [];

    const { ledger } = setup({
      verify: ({ challenge, proof }: { challenge: unknown; proof: unknown }) => {
        seen.push(challenge);

        return proof === PROOF;
      },
    });

    const o = await ledger.record(orderInput());
    const c = ledger.challenge(o.id);
    expect(c.ok && c.challenge).toMatchObject({
      recordId: o.id,
      content: canonical({ action: "order.place", target: { id: "order", label: "Order" }, after: { total: 50 } }),
    });
    expect(await ledger.confirm(o.id, "wrong")).toEqual(NEEDS);
    expect(await ledger.confirm(o.id, PROOF)).toEqual(NEEDS); // challenge was used up
    expect(seen).toHaveLength(1);
  });
});

describe("failure reasons", () => {
  it("a confirm whose apply throws passes the site's text through and records the error", async () => {
    const ledger = newLedger();
    ledger.register(
      "order.place",
      spyHandler("irreversible", { apply: () => Promise.reject(new Error("bank said no")) }),
    );
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    const res = await confirmAsPerson(ledger, o.id);
    expect(res.ok === false && res.reason).toContain("bank said no");
    expect(ledger.get(o.id)).toMatchObject({ status: "failed", error: "bank said no" });
  });

  it("a verify that times out goes back to pending, with no error recorded", async () => {
    const ledger = newLedger({ stepTimeoutMs: 5, verify: () => new Promise<boolean>(() => {}) });
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.startBatch("x", agent);
    const o = await ledger.record(orderInput());
    ledger.challenge(o.id);
    expect(await ledger.confirm(o.id, PROOF)).toEqual({ ok: false, reason: "Verification timed out. Try again." });
    expect(ledger.get(o.id)!.status).toBe("pending");
    expect(ledger.get(o.id)).not.toHaveProperty("error");
  });
});

describe("expiry", () => {
  it("a pending record past expiresAt expires and cannot be confirmed", async () => {
    let now = 1000;
    const { ledger, order } = setup({ now: () => now });
    const o = await ledger.record({ ...orderInput(), expiresAt: 2000 });
    expect(ledger.challenge(o.id).ok).toBe(true);
    now = 2001;
    expect(await ledger.confirm(o.id, PROOF)).toEqual({ ok: false, reason: "Cannot confirm a record that is expired" });
    expect(ledger.get(o.id)!.status).toBe("expired");
    expect(ledger.toAgentText()).toContain("expired");
    expect(order.applied).toEqual([]);
  });
});
