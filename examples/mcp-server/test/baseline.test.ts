import { afterEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import { agent, makeApp, textOf } from "./helpers.ts";

const call = (c: Client, name: string, args: Record<string, unknown> = {}) => c.callTool({ name, arguments: args });

let client: Client | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
});

describe("baseline mode (without Ashiato)", () => {
  it("lists the same agent tools with no panel link and no app-only tools", async () => {
    const app = makeApp({ baseline: true });
    client = await agent(app);
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "add_to_cart",
        "get_order_history",
        "place_order",
        "review_cart_changes",
        "remove_from_cart",
        "set_quantity",
        "substitute_item",
      ].sort(),
    );

    for (const t of tools) expect(t._meta, t.name).toBeUndefined();
    expect((await client.listResources()).resources).toEqual([]);
  });

  it("keeps the annotations of the Ashiato tools", async () => {
    const plain = await agent(makeApp({ baseline: true }));
    const full = await agent(makeApp());

    try {
      const note = async (c: Client) =>
        Object.fromEntries((await c.listTools()).tools.map((t) => [t.name, t.annotations]));

      expect(await note(plain)).toEqual(await note(full));
    } finally {
      await plain.close();
      await full.close();
    }
  });

  it("carries no Ashiato view, token or ledger record, and places the order at once", async () => {
    const app = makeApp({ baseline: true });
    client = await agent(app);

    const results = [
      await call(client, "add_to_cart", { sku: "sourdough", qty: 1 }),
      await call(client, "substitute_item", { want: "oat-milk", use: "almond-milk", qty: 2 }),
      await call(client, "set_quantity", { sku: "sourdough", qty: 2 }),
    ];

    const order = await call(client, "place_order", { delivery: "sat-9-11" });
    const finish = await call(client, "review_cart_changes");

    for (const r of [...results, order, finish]) {
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent).toBeUndefined();
      expect(r._meta).toBeUndefined();
    }

    expect(textOf(order)).toContain("Order placed at Fresh Market");
    expect(textOf(order)).toContain("Total $21.58");
    expect(textOf(order)).not.toMatch(/pending|confirm|undo/i);
    expect(app.person("ana").ledger.current()).toEqual([]);
    expect(app.person("ana").cart.placed.size).toBe(1);
    expect(app.person("ana").cart.lines()).toEqual([]);
  });

  it("names the valid ids on an unknown product", async () => {
    client = await agent(makeApp({ baseline: true }));
    const r = await call(client, "add_to_cart", { sku: "greek-yogurt", qty: 1 });

    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('There is no product "greek-yogurt"');
    expect(textOf(r)).toContain("yogurt (Greek yogurt, $4.79 per tub)");
  });
});

describe("tool text the model needs (both modes)", () => {
  it("Ashiato mode: cart lines with price, the total and the store; place_order still says it is not done", async () => {
    client = await agent(makeApp());
    const add = await call(client, "add_to_cart", { sku: "eggs", qty: 2 });

    expect(textOf(add)).toContain("Cart at Fresh Market: 2 × Free-range eggs (eggs) at $5.99 per dozen. Total $11.98.");
    const order = await call(client, "place_order", { delivery: "sat-9-11" });

    expect(textOf(order)).toContain("Do not report this as done");
    expect(textOf(order)).toContain("Total $11.98");

    const bad = await call(client, "add_to_cart", { sku: "greek-yogurt", qty: 1 });

    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("Valid product ids: sourdough (Sourdough loaf, $6.50 per loaf)");
  });
});
