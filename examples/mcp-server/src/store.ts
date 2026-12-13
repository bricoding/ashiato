// One person's cart on the server. The grocery tools (from examples/grocery) change it; the site
// page re-reads it from /api/cart. The ledger stays the record of what changed (D42).
import type { ChangeRecord } from "@ashiato/core";
import type { Line, OrderAfter, OrderLine, Product, Store } from "@ashiato/example-grocery/tools";

export const CATALOG: Record<string, Product> = {
  sourdough: { name: "Sourdough loaf", price: 6.5, unit: "loaf" },
  eggs: { name: "Free-range eggs", price: 5.99, unit: "dozen" },
  spinach: { name: "Baby spinach", price: 3.49, unit: "bag" },
  yogurt: { name: "Greek yogurt", price: 4.79, unit: "tub" },
  coffee: { name: "Coffee beans, medium", price: 16.0, unit: "bag" },
  bananas: { name: "Bananas", price: 1.99, unit: "bunch" },
  "almond-milk": { name: "Almond milk", price: 4.29, unit: "carton" },
  "oat-milk": { name: "Oat milk", price: 4.49, unit: "carton" },
};

const OUT_OF_STOCK = new Set(["oat-milk"]);

/** An order the server placed: exactly the lines and total frozen in the record's `after`. */
export interface Placed {
  recordId: string;
  lines: OrderLine[];
  total: number;
  delivery: string;
  at: number;
}

export interface Cart extends Store {
  /** Orders placed, by record id: a repeat for the same record is a retry and places nothing. */
  readonly placed: Map<string, Placed>;
}

export function newCart(): Cart {
  let lines: Line[] = [];
  const placed = new Map<string, Placed>();

  return {
    placed,
    product: (sku) => CATALOG[sku],
    line: (sku) => lines.find((l) => l.sku === sku),
    lines: () => lines.map((l) => ({ ...l })),
    add: (line) => {
      lines.push({ sku: line.sku, qty: line.qty });
    },
    remove: (sku) => {
      lines = lines.filter((l) => l.sku !== sku);
    },
    setQty: (sku, qty) => {
      const l = lines.find((x) => x.sku === sku);

      if (l) l.qty = qty;
    },
    inStock: (sku) => !OUT_OF_STOCK.has(sku),
    pastOrders: (limit) =>
      `${Math.min(limit, 3)} past orders found: sourdough, eggs, spinach, Greek yogurt, coffee, bananas and oat milk most weeks.`,
    // Runs only as the ledger's apply at confirm, after the server's verify accepted the passkey.
    placeOrder: async (order: OrderAfter, record: ChangeRecord) => {
      if (placed.has(record.id)) return;

      if (!Array.isArray(order?.lines) || !order.lines.length || typeof order.total !== "number")
        throw new Error("There is nothing to order.");
      placed.set(record.id, {
        recordId: record.id,
        lines: order.lines.map((l) => ({ sku: l.sku, qty: l.qty, name: l.name, price: l.price })),
        total: order.total,
        delivery: order.delivery,
        at: Date.now(),
      });

      // The ordered lines leave the cart; anything added since stays.
      for (const l of order.lines) lines = lines.filter((x) => x.sku !== l.sku);
    },
  };
}
