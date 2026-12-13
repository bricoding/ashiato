// D45 (B, 2026-11-25): undoing anything in a run declines that run's pending order, on the server
// ledger, after the undo settles. The agent's next tool result says to prepare the order again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import { APP_TOOLS, CAPABILITY_META } from "@ashiato/mcp-app";
import type { Capability } from "@ashiato/mcp-app";
import type { App } from "../src/app.ts";
import { agent, call, makeApp, page, signIn, textOf } from "./helpers.ts";

let app: App;
let ana: Client;

beforeEach(async () => {
  app = makeApp();
  ana = await agent(app);
});

afterEach(async () => {
  await ana.close();
});

const ledger = () => app.person("ana").ledger;

const orderOf = () =>
  ledger()
    .current()
    .find((r) => r.risk === "irreversible")!;

const byName = (s: string) =>
  ledger()
    .current()
    .find((r) => r.summary === s)!;

async function orderRun() {
  await ana.callTool({ name: "add_to_cart", arguments: { sku: "sourdough", qty: 1 } });
  await ana.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 2 } });
  await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
  const done = await ana.callTool({ name: "review_cart_changes", arguments: {} });

  return (done._meta as Record<string, unknown>)[CAPABILITY_META] as Capability;
}

it("an undo from the panel after the order is pending declines the order; no confirm is possible", async () => {
  const cap = await orderRun();
  await ana.callTool({
    name: APP_TOOLS.revert,
    arguments: { token: cap.token, id: byName("Added Sourdough loaf").id },
  });
  await vi.waitFor(() => expect(orderOf().status).toBe("declined"));
  expect(byName("Added Free-range eggs").status).toBe("applied");
  const cookie = await signIn(app);
  const c = await call(app, page("/ashiato/challenge", { body: { id: orderOf().id }, cookie }));
  expect(((await c.json()) as { result: { ok: boolean } }).result.ok).toBe(false);
  // The agent's text and its next tool result say the order is declined and needs preparing again, once.
  expect(ledger().toAgentText()).toMatch(/declined/);
  const next = await ana.callTool({ name: "get_order_history", arguments: {} });
  expect(textOf(next)).toMatch(/order was cancelled.*place_order/is);
  expect(textOf(await ana.callTool({ name: "get_order_history", arguments: {} }))).not.toMatch(/order was cancelled/i);
});

it("an undo on the site page declines it too", async () => {
  await orderRun();
  const cookie = await signIn(app);
  await call(app, page("/ashiato/revert", { body: { id: byName("Added Free-range eggs").id }, cookie }));
  await vi.waitFor(() => expect(orderOf().status).toBe("declined"));
});

it("Undo all declines the pending order", async () => {
  const cap = await orderRun();
  await ana.callTool({ name: APP_TOOLS.revertAll, arguments: { token: cap.token } });
  await vi.waitFor(() => expect(orderOf().status).toBe("declined"));
  expect(orderOf().declinedBy).toBe("person");
});

it("an undo in a run with no pending order changes nothing else; the earlier run's order was cancelled by that run's cart changes", async () => {
  await orderRun();
  const first = orderOf();
  const r = await ana.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
  await ana.callTool({ name: "add_to_cart", arguments: { sku: "coffee", qty: 1 } });
  await ana.callTool({ name: "review_cart_changes", arguments: {} });
  const cap = (r._meta as Record<string, unknown>)[CAPABILITY_META] as Capability;
  await ana.callTool({ name: APP_TOOLS.revert, arguments: { token: cap.token, id: byName("Added Bananas").id } });
  await new Promise((res) => setTimeout(res, 20));
  expect(byName("Added Bananas").status).toBe("reverted");
  expect(byName("Added Coffee beans, medium").status).toBe("applied");
  expect(ledger().get(first.id)!.status).toBe("declined");
});

it("the agent's later cart change cancels the waiting order, once, and a new order is the only one waiting (finding M)", async () => {
  const { orderDeclinedNote, ORDER_REPLACED_NOTE } = await import("@ashiato/example-grocery/order-guard");
  await orderRun();
  const first = orderOf();
  const removed = await ana.callTool({ name: "remove_from_cart", arguments: { sku: "eggs" } });
  await vi.waitFor(() => expect(ledger().get(first.id)!.status).toBe("declined"));
  expect(orderDeclinedNote(ledger().get(first.id)!, ledger().current())).toBe(ORDER_REPLACED_NOTE);
  expect(textOf(removed)).toMatch(/cart changed after the order was prepared.*cancelled.*place_order/is);
  expect(textOf(await ana.callTool({ name: "get_order_history", arguments: {} }))).not.toMatch(/cart changed after/i);
  await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });

  const waiting = ledger()
    .current()
    .filter((r) => r.action === "order.place" && r.status === "pending");

  expect(waiting).toHaveLength(1);
  expect(waiting[0]!.id).not.toBe(first.id);
});
