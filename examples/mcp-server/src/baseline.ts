// "Without Ashiato" (ASHIATO_MCP_BASELINE=1): the same agent tools, names, inputs and annotations, but
// the way a typical shop MCP server behaves. Changes go straight to the cart, the order is placed at
// once, and nothing is recorded for the person: no ledger, no review panel, no capability tokens, no
// app-only tools. The ledger, passkeys and site page still exist in the process but this server never
// touches them; it is only for comparing the experience in an MCP host.
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { ChangeRecord } from "@ashiato/core";
import type { OrderLine } from "@ashiato/example-grocery/tools";
import { cartText, catalogText } from "./cart-text.ts";
import { INPUTS, mcpAnnotations, text } from "./mcp.ts";
import type { Person } from "./people.ts";

type Args = { sku?: string; qty?: number; want?: string; use?: string; limit?: number; delivery?: string };

const DESCRIPTIONS: Record<string, string> = {
  get_order_history: "Get the customer's past orders.",
  add_to_cart: "Add a product to the cart.",
  substitute_item: "Add a replacement for a product that is out of stock.",
  set_quantity: "Change the quantity of a product in the cart.",
  remove_from_cart: "Take a product out of the cart.",
  place_order: "Place the order for the items in the cart.",
  review_cart_changes: "Show what is in the cart.",
};

export function buildBaselineServer(person: Person, siteName: string): McpServer {
  const { cart } = person;
  const server = new McpServer({ name: "fresh-market", version: "0.0.0" });

  const fail = (message: string, ...more: string[]): CallToolResult => ({
    isError: true,
    content: text(message, ...more),
  });

  const unknown = (id: string | undefined) => fail(`There is no product "${id}".`, catalogText());
  const reply = (...lines: string[]): CallToolResult => ({ content: text(...lines, cartText(cart, siteName)) });

  const handlers: Record<string, (a: Args) => CallToolResult | Promise<CallToolResult>> = {
    get_order_history: (a) => ({ content: text(cart.pastOrders(a.limit ?? 3)) }),
    add_to_cart: (a) => {
      const p = cart.product(a.sku!);

      if (!p) return unknown(a.sku);

      if (cart.line(a.sku!)) return fail(`${p.name} is already in the cart. Use set_quantity.`);

      if (!cart.inStock(a.sku!)) return fail(`${p.name} is out of stock. Use substitute_item to pick a replacement.`);
      cart.add({ sku: a.sku!, qty: a.qty! });

      return reply(`Added ${a.qty} × ${p.name} to the cart.`);
    },
    substitute_item: (a) => {
      const want = cart.product(a.want!);
      const use = cart.product(a.use!);

      if (!want) return unknown(a.want);

      if (!use) return unknown(a.use);

      if (cart.inStock(a.want!)) return fail(`${want.name} is in stock. Use add_to_cart.`);

      if (!cart.inStock(a.use!)) return fail(`${use.name} is out of stock too.`);

      if (cart.line(a.use!)) return fail(`${use.name} is already in the cart. Use set_quantity.`);
      cart.add({ sku: a.use!, qty: a.qty! });

      return reply(`Added ${a.qty} × ${use.name} in place of ${want.name}.`);
    },
    set_quantity: (a) => {
      const p = cart.product(a.sku!);

      if (!p) return unknown(a.sku);

      if (!cart.line(a.sku!)) return fail(`${p.name} is not in the cart. Use add_to_cart.`);
      cart.setQty(a.sku!, a.qty!);

      return reply(`Updated ${p.name} to ${a.qty}.`);
    },
    remove_from_cart: (a) => {
      const p = cart.product(a.sku!);

      if (!p) return unknown(a.sku);

      if (!cart.line(a.sku!)) return fail(`${p.name} is not in the cart.`);
      cart.remove(a.sku!);

      return reply(`Removed ${p.name} from the cart.`);
    },
    place_order: async (a) => {
      const lines = cart.lines().flatMap((l): OrderLine[] => {
        const p = cart.product(l.sku);

        return p ? [{ sku: l.sku, qty: l.qty, name: p.name, price: p.price }] : [];
      });

      if (!lines.length) return fail("The cart is empty.");
      const total = Math.round(lines.reduce((t, l) => t + l.price * l.qty, 0) * 100) / 100;
      const summary = cartText(cart, siteName);
      // The cart's order step only reads the record's id, to make a repeat a no-op.
      await cart.placeOrder({ delivery: a.delivery!, lines, total }, { id: randomUUID() } as ChangeRecord);

      return {
        content: text(
          `Order placed at ${siteName} for delivery ${a.delivery}. Total $${total.toFixed(2)}.`,
          summary.replace(/^Cart at/, "Ordered from"),
        ),
      };
    },
    review_cart_changes: () => ({ content: text(cartText(cart, siteName)) }),
  };

  for (const tool of person.tools) {
    const handler = handlers[tool.name];

    if (!handler) continue;
    server.registerTool(
      tool.name,
      {
        ...(tool.title ? { title: tool.title } : {}),
        description: DESCRIPTIONS[tool.name] ?? tool.name,
        inputSchema: INPUTS[tool.name]!,
        annotations: mcpAnnotations(tool.annotations),
      },
      async (args: unknown) => handler(args as Args),
    );
  }

  return server;
}
