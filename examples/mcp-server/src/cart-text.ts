// What the model is told about the cart and the catalog, in both modes: item names with quantity and
// unit price, the total, the store's name, and (on an unknown product id) the ids that exist.
import type { Cart } from "./store.ts";
import { CATALOG } from "./store.ts";

const money = (n: number) => `$${n.toFixed(2)}`;

export const cartText = (cart: Cart, siteName: string): string => {
  const lines = cart.lines().flatMap((l) => {
    const p = cart.product(l.sku);

    return p ? [{ ...l, p }] : [];
  });

  if (!lines.length) return `The cart at ${siteName} is empty.`;
  const total = Math.round(lines.reduce((t, l) => t + l.p.price * l.qty, 0) * 100) / 100;

  return `Cart at ${siteName}: ${lines
    .map((l) => `${l.qty} × ${l.p.name} (${l.sku}) at ${money(l.p.price)} per ${l.p.unit}`)
    .join("; ")}. Total ${money(total)}.`;
};

/** The ids a call may use, with their names and prices. */
export const catalogText = (): string =>
  `Valid product ids: ${Object.entries(CATALOG)
    .map(([id, p]) => `${id} (${p.name}, ${money(p.price)} per ${p.unit})`)
    .join(", ")}.`;
