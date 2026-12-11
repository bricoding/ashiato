import { reactive } from "vue";
import type { ChangeRecord } from "@ashiato/core";
import type { Line, OrderAfter, Store } from "@ashiato/example-grocery/tools";
import { CATALOG, OUT_OF_STOCK, placeOrder } from "@ashiato/example-shared/site";

/**
 * The cart, owned the Vue way: a `reactive` object. The grocery tools change it through the `Store`
 * interface, and Vue re-renders the lines.
 */
export const cart = reactive<{ lines: Line[] }>({ lines: [] });

export const store: Store = {
  product: (sku) => CATALOG[sku],
  line: (sku) => cart.lines.find((l) => l.sku === sku),
  lines: () => cart.lines,
  add: (line) => {
    cart.lines.push({ ...line });
  },
  remove: (sku) => {
    cart.lines = cart.lines.filter((l) => l.sku !== sku);
  },
  setQty: (sku, qty) => {
    const l = cart.lines.find((x) => x.sku === sku);

    if (l) l.qty = qty;
  },
  placeOrder: (_order: OrderAfter, record: ChangeRecord) => placeOrder(record),
  inStock: (sku) => !OUT_OF_STOCK.has(sku),
  pastOrders: (limit) =>
    `${Math.min(limit, 3)} past orders found: sourdough, eggs, spinach, Greek yogurt, coffee, bananas and oat milk most weeks.`,
};
