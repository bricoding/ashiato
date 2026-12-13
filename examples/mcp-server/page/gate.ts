// What the site page and the standalone confirm page (D50) share: the shop's words for the order, and
// base64url for the passkey calls. The WebAuthn challenge is the server ledger's own nonce (server-made,
// single use, kept with its record); the server's verify checks the assertion against it.
import { orderItems, orderText } from "@ashiato/example-grocery/tools";
import type { OrderAfter } from "@ashiato/example-grocery/tools";

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const money = (n: number) => `$${n.toFixed(2)}`;

export const b64u = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/**
 * What the person approves, as text and from the record's frozen `after` only (never the live cart): the
 * count, total and delivery in `summary`, then `items`: each line with its quantity, name and price when
 * the order was prepared.
 */
export function orderView(r: { after?: unknown; actor: { name: string } }) {
  const o = r.after as OrderAfter | undefined;

  if (!o) return { summary: "Your order.", items: [] as string[] };

  return {
    summary: `${orderText(o)}, delivered Saturday 9–11am. Prepared by ${r.actor.name}.`,
    items: orderItems(o),
  };
}
