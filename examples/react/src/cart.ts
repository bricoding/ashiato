import { useSyncExternalStore } from "react";
import type { ChangeRecord } from "@ashiato/core";
import type { Line, OrderAfter, Store } from "@ashiato/example-grocery/tools";
import { CATALOG, OUT_OF_STOCK, placeOrder } from "@ashiato/example-shared/site";

/**
 * The cart, owned the React way: an immutable list behind `useSyncExternalStore`. The grocery tools
 * change it through the `Store` interface, and React re-renders the lines.
 */
let lines: readonly Line[] = [];
const listeners = new Set<() => void>();

const set = (next: readonly Line[]) => {
  lines = next;

  for (const l of listeners) l();
};

export const store: Store = {
  product: (sku) => CATALOG[sku],
  line: (sku) => lines.find((l) => l.sku === sku),
  lines: () => lines,
  add: (line) => set([...lines, { ...line }]),
  remove: (sku) => set(lines.filter((l) => l.sku !== sku)),
  setQty: (sku, qty) => set(lines.map((l) => (l.sku === sku ? { ...l, qty } : l))),
  placeOrder: (_order: OrderAfter, record: ChangeRecord) => placeOrder(record),
  inStock: (sku) => !OUT_OF_STOCK.has(sku),
  pastOrders: (limit) =>
    `${Math.min(limit, 3)} past orders found: sourdough, eggs, spinach, Greek yogurt, coffee, bananas and oat milk most weeks.`,
};

const subscribe = (fn: () => void) => {
  listeners.add(fn);

  return () => {
    listeners.delete(fn);
  };
};

export const useCart = () => useSyncExternalStore(subscribe, () => lines);
