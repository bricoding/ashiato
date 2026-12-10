// What the site page and the standalone confirm page (D50) share: the shop's words for the order,
// and the passkey request. The WebAuthn challenge is the server ledger's own nonce (server-made,
// single use, kept with its record), as base64url; the server's verify checks the assertion against it.
import type { ConnectOptions } from "@ashiato/elements";
import type { ChangeRecord } from "@ashiato/core";
import { ORDER_CANCELLED_OUTCOME } from "@ashiato/example-grocery/order-guard";
import { orderItems, orderText } from "@ashiato/example-grocery/tools";
import type { OrderAfter } from "@ashiato/example-grocery/tools";

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const money = (n: number) => `$${n.toFixed(2)}`;

export const b64u = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const orderOf = (r: { after?: unknown }) => r.after as OrderAfter | undefined;

/** `ashi-confirm`'s text and passkey hook. `cancelledBySite`: whether a declined order was declined by the server after the person's undo (D45). */
export const confirmOptions = (
  cancelledBySite: (r: ChangeRecord) => boolean,
): NonNullable<ConnectOptions["confirm"]> => ({
  passkey: (c) => ({
    challenge: b64u(new TextEncoder().encode(c.nonce)),
    rpId: location.hostname,
    userVerification: "required",
    timeout: 60_000,
  }),
  title: () => "Your agent prepared this order",
  // What the person approves, as text and from the frozen `after` only (never the live cart): the count, total
  // and delivery here, then `items`: each line with its quantity, name and price when the order was prepared.
  summary: (r) => {
    const o = orderOf(r);

    if (!o) return "Your order.";

    return `${orderText(o)}, delivered Saturday 9–11am. Prepared by ${r.actor.name}.`;
  },
  items: (r) => {
    const o = orderOf(r);

    return o ? orderItems(o) : [];
  },
  actionLabel: (r) => `Place order · ${money(orderOf(r)?.total ?? 0)}`,
  outcome: (r) =>
    cancelledBySite(r)
      ? ORDER_CANCELLED_OUTCOME
      : ((
          {
            confirmed: "Order placed.",
            declined: "You declined. The cart is still here.",
            expired: "This order expired.",
          } as Record<string, string>
        )[r.status] ?? ""),
});
