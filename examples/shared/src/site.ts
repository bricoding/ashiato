/**
 * The site's framework-free parts: the catalog, the site-written text, the passkey calls to the
 * grocery example's server (reused through its Vite plugin), and the ledger with the grocery tools
 * on the WebMCP bridge, shared by the React and Vue examples. The cart itself is framework state
 * (each example's src/cart.ts); this file only sees it through the grocery tools' `Store` interface.
 */
import { Ledger } from "@ashiato/core";
import type { Challenge, ChangeRecord } from "@ashiato/core";
import { connect } from "@ashiato/elements";
import "@ashiato/elements/on-hold";
import type { ConnectOptions, PasskeyRequestOptions } from "@ashiato/elements";
import {
  ORDER_CANCELLED_OUTCOME,
  ORDER_CANCELLED_TEXT,
  declineOrderOnUndo,
  orderCancelledBySite,
  orderDeclinedNote,
} from "@ashiato/example-grocery/order-guard";
import { groceryTools, orderItems, orderText } from "@ashiato/example-grocery/tools";
import type { OrderAfter, Product, Store } from "@ashiato/example-grocery/tools";
import { webmcp } from "@ashiato/webmcp";
import type { ToolResult } from "@ashiato/webmcp";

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

export const OUT_OF_STOCK = new Set(["oat-milk"]);
export const money = (n: number) => "$" + n.toFixed(2);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The grocery story: the same tool calls as the grocery example's simulated agent. */
export const SCRIPT: [string, Record<string, unknown>][] = [
  ["get_order_history", { limit: 3 }],
  ["add_to_cart", { sku: "sourdough", qty: 1 }],
  ["add_to_cart", { sku: "eggs", qty: 1 }],
  ["add_to_cart", { sku: "spinach", qty: 1 }],
  ["add_to_cart", { sku: "yogurt", qty: 2 }],
  ["add_to_cart", { sku: "coffee", qty: 1 }],
  ["add_to_cart", { sku: "bananas", qty: 1 }],
  ["substitute_item", { want: "oat-milk", use: "almond-milk", qty: 2 }],
  ["set_quantity", { sku: "eggs", qty: 2 }],
  ["place_order", { delivery: "sat-9-11" }],
];

/* ---------- Server calls (the grocery example's passkey server) ---------- */
const post = (path: string, body: unknown) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Only /api/session starts a server session; every other call waits for it. */
const session = post("/api/session", {}).catch(() => undefined);

async function api<T = Record<string, unknown>>(path: string, body: unknown = {}): Promise<T & { error?: string }> {
  await session;
  const res = await post(path, body);
  const json = await res.json().catch(() => ({ error: `The store answered ${res.status}` }));

  return res.ok ? json : { ...json, error: json.error ?? `The store answered ${res.status}` };
}

const b64u = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** The site's "Create a passkey" step, behind the enrolment code the dev server prints. Returns the status text. */
export async function createPasskey(code: string): Promise<string> {
  const o = await api<{
    challenge: string;
    user: { id: string; name: string; displayName: string };
    excludeCredentials?: { id: string }[];
  }>("/api/passkey/register-options", { code });

  if (o.error) return `Couldn't create a passkey: ${o.error}`;
  let cred: PublicKeyCredential;

  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        ...(o as unknown as PublicKeyCredentialCreationOptions),
        challenge: fromB64u(o.challenge),
        user: { ...o.user, id: fromB64u(o.user.id) },
        excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({
          ...c,
          id: fromB64u(c.id),
          type: "public-key" as const,
        })),
      },
    })) as PublicKeyCredential;
  } catch (e) {
    return `No passkey was created${e instanceof Error ? ` (${e.name})` : ""}.`;
  }

  const r = cred.response as AuthenticatorAttestationResponse;

  const res = await api("/api/passkey/register", {
    response: {
      id: cred.id,
      rawId: b64u(cred.rawId),
      type: cred.type,
      clientExtensionResults: cred.getClientExtensionResults(),
      ...(cred.authenticatorAttachment && { authenticatorAttachment: cred.authenticatorAttachment }),
      response: {
        clientDataJSON: b64u(r.clientDataJSON),
        attestationObject: b64u(r.attestationObject),
        transports: r.getTransports?.() ?? [],
      },
    },
  });

  return res.error ? `Couldn't create a passkey: ${res.error}` : "Passkey created. You can use it to confirm orders.";
}

/** The ledger's `verify`: the server checks the assertion. The page never decides. */
const verify = async ({ record, challenge, proof }: { record: ChangeRecord; challenge: Challenge; proof: unknown }) =>
  (
    await api<{ ok: boolean }>("/api/passkey/verify", {
      recordId: record.id,
      content: challenge.content,
      nonce: challenge.nonce,
      response: proof,
    })
  ).ok === true;

/** `place_order`'s execute at confirm: the server places exactly the verified order, once per record id. */
export async function placeOrder(record: ChangeRecord): Promise<void> {
  const res = await api<{ placed: boolean }>("/api/order", { recordId: record.id });

  if (!res.placed) throw new Error(res.error ?? "The store didn't place the order");
}

/* ---------- Site-written text ---------- */
/** D45: whether a declined order was declined because the person undid something in its run. */
let cancelledBySite: (r: ChangeRecord) => boolean = () => false;
const total = (r: ChangeRecord) => (r.after as OrderAfter).total;

const options: ConnectOptions = {
  markText: (recs) => {
    const kinds = recs.map((r) => r.action);

    if (kinds.includes("cart.substitute")) return "Substituted by agent";

    if (kinds.includes("cart.add"))
      return kinds.includes("cart.setQty") ? "Added by agent · quantity changed" : "Added by agent";

    if (kinds.includes("cart.setQty")) return "Quantity changed by agent";

    return "Changed by agent";
  },
  announce: {
    batch: (s, b) => {
      let m = `${b.actor.name} made ${plural(s.applied, "change")} to your cart.`;

      if (s.flagged) m += ` ${s.flagged} need${s.flagged === 1 ? "s" : ""} your review.`;

      if (s.pending) m += " Checkout is waiting for you.";

      return m;
    },
    human: (kind, r, d) =>
      ({
        revert: `Undone: ${r.summary}.`,
        "revert-all": d.kind === "revert-all" ? `Undone: ${plural(d.records.length, "change")}.` : "",
        keep: `Kept: ${r.summary}.`,
        confirm: "Order placed.",
        decline: cancelledBySite(r) ? ORDER_CANCELLED_TEXT : "Order not placed. Your cart is unchanged.",
      })[kind],
  },
  review: {
    reversibleNote: "Everything here can be undone until checkout.",
    finalNote: "Order placed. These changes are final.",
    gotoLabel: () => "Review order",
    declinedNote: orderDeclinedNote,
  },
  confirm: {
    passkey: async (c, r) => {
      const o = await api<PasskeyRequestOptions>("/api/passkey/auth-options", {
        recordId: r.id,
        content: c.content,
        nonce: c.nonce,
      });

      if (o.error) throw new Error(o.error);

      return o;
    },
    title: () => "Your agent prepared this order",
    summary: (r) =>
      `${orderText(r.after as OrderAfter)}, delivered Saturday 9–11am. Prepared by ${r.actor.name} for “${r.intent}”.`,
    items: (r) => orderItems(r.after as OrderAfter),
    actionLabel: (r) => `Place order · ${money(total(r))}`,
    outcome: (r) =>
      cancelledBySite(r)
        ? ORDER_CANCELLED_OUTCOME
        : ((
            {
              confirmed: "Order placed.",
              declined: "You declined. The cart is still here and the agent has been told.",
              expired: "This order expired before you confirmed it.",
            } as Record<string, string>
          )[r.status] ?? ""),
  },
};

/* ---------- Ledger, tools, agent ---------- */
/** One ledger for the page, connected once at startup. The grocery tools act on the framework's cart through `store`. */
export function startSite(store: Store) {
  const ledger = new Ledger({ verify, stepTimeoutMs: 10_000 });

  const bridge = webmcp(ledger, {
    actor: { kind: "agent", name: "Browser agent", via: "webmcp" },
    intent: "Agent session",
  });

  // D45: an undo in a run declines its pending order; the agent's next tool result says so.
  const guard = declineOrderOnUndo(ledger);
  cancelledBySite = orderCancelledBySite(ledger);
  const tools = groceryTools(bridge, store, { notice: guard.notice });
  void bridge.register(tools.tools);
  // The server refuses passkey enrolment while a run is going.
  ledger.addEventListener("batchstart", () => void api("/api/run", { running: true }));
  ledger.addEventListener("batchend", () => void api("/api/run", { running: false }));
  connect(ledger, options);

  const text = (r: ToolResult) => r.content.map((c) => c.text).join(" ");

  /** One tool call, the way a WebMCP agent makes it. */
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    text(await tools.byName(name)!.execute(structuredClone(args)));

  /** The simulated agent: the grocery story, no model. */
  const run = async () => {
    ledger.startBatch("Reorder my usual groceries", { kind: "agent", name: "Shopping agent", via: "webmcp" });

    for (const [name, args] of SCRIPT) await call(name, args);
    ledger.endBatch();

    return call("review_cart_changes");
  };

  return { ledger, call, run };
}

declare global {
  /** Test hooks. `call` makes one tool call, the way a WebMCP agent would; nothing here can confirm. */
  interface Window {
    ashiatoExample: {
      run(): Promise<string>;
      records(): ChangeRecord[];
      call(name: string, args?: Record<string, unknown>): Promise<string>;
    };
  }
}
