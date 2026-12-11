import { expect, it } from "vitest";
import { PROOF, agent, newLedger } from "./helpers.js";
import type { ChangeRecord, RecordInput } from "../src/index.js";

// The prototype's agent run (prototype/index.html SCRIPT), replayed against a plain cart.
const CATALOG: Record<string, string> = {
  sourdough: "Sourdough loaf",
  eggs: "Free-range eggs",
  spinach: "Baby spinach",
  yogurt: "Greek yogurt",
  coffee: "Coffee beans, medium",
  bananas: "Bananas",
  "almond-milk": "Almond milk",
  "oat-milk": "Oat milk",
};

type Line = { sku: string; qty: number };

const after = (r: ChangeRecord) => r.after as Line;

const add = (sku: string, qty: number): RecordInput => ({
  action: "cart.add",
  target: { id: `line-${sku}`, label: CATALOG[sku]! },
  before: { sku, qty: 0 },
  after: { sku, qty },
  summary: `Added ${CATALOG[sku]}`,
});

it("grocery story: marks, holds, undoes and confirms as the spec says", async () => {
  let cart: Line[] = [];
  let placed = false;
  const ledger = newLedger();

  const addLine = {
    risk: "reversible" as const,
    creates: true,
    apply: (r: ChangeRecord) => {
      cart.push({ ...after(r) });
    },
    revert: (r: ChangeRecord) => {
      cart = cart.filter((l) => l.sku !== after(r).sku);
    },
  };

  ledger.register("history.read", { risk: "read" });
  ledger.register("cart.add", addLine);
  // Undoing a substitute removes the substitute. The wanted item (before) is out of stock, so it is not put back.
  ledger.register("cart.substitute", addLine);
  ledger.register("cart.setQty", {
    risk: "reversible",
    apply: (r) => {
      cart.find((l) => l.sku === after(r).sku)!.qty = after(r).qty;
    },
    revert: (r) => {
      const b = r.before as Line;
      cart.find((l) => l.sku === b.sku)!.qty = b.qty;
    },
  });
  ledger.register("order.place", {
    risk: "irreversible",
    apply: () => {
      placed = true;
    },
  });

  ledger.startBatch("Reorder my usual groceries", agent);
  await ledger.record({
    action: "history.read",
    target: { id: "history", label: "Past orders" },
    after: null,
    summary: "Read past orders",
  });

  for (const [sku, qty] of [
    ["sourdough", 1],
    ["eggs", 1],
    ["spinach", 1],
    ["yogurt", 2],
    ["coffee", 1],
    ["bananas", 1],
  ] as const)
    await ledger.record(add(sku, qty));

  const swap = await ledger.record({
    action: "cart.substitute",
    target: { id: "line-almond-milk", label: "Almond milk" },
    before: { sku: "oat-milk", qty: 2 },
    after: { sku: "almond-milk", qty: 2 },
    summary: "Swapped oat milk for almond milk",
    flag: { reason: "Oat milk was out of stock, so I picked almond milk." },
  });

  const eggs = await ledger.record({
    action: "cart.setQty",
    target: { id: "line-eggs", label: "Free-range eggs" },
    before: { sku: "eggs", qty: 1 },
    after: { sku: "eggs", qty: 2 },
    summary: "Eggs: 1 → 2 dozen",
  });

  // The agent tries to mark the order as safe; the site registered it as irreversible.
  const order = await ledger.record({
    action: "order.place",
    risk: "read",
    target: { id: "order", label: "Order" },
    after: { delivery: "sat-9-11" },
    summary: "Place the order",
  });

  ledger.endBatch();

  expect(cart).toHaveLength(7);
  expect(cart.find((l) => l.sku === "eggs")!.qty).toBe(2);
  expect(ledger.summary()).toMatchObject({ applied: 8, flagged: 1, reads: 1, pending: 1 });
  expect(ledger.toAgentText()).toMatch(/Do not report this as done\.$/);
  expect(placed).toBe(false);

  // The agent cannot confirm: it has no proof the site's verifier accepts.
  ledger.challenge(order.id);
  expect((await ledger.confirm(order.id, "user-verification")).ok).toBe(false);
  expect(placed).toBe(false);

  expect((await ledger.revert(swap.id)).ok).toBe(true);
  expect(cart.some((l) => l.sku === "almond-milk")).toBe(false);

  // The person verifies on the site.
  ledger.challenge(order.id);
  expect(await ledger.confirm(order.id, PROOF)).toEqual({ ok: true });
  expect(placed).toBe(true);
  expect(await ledger.revert(eggs.id)).toEqual({
    ok: false,
    reason: "This batch is final: an action in it was confirmed",
  });
});
