// The site page: no Ledger here. Every element binds to this person's ledger on the server, through
// `remoteLedger` (D33). The cart lives on the server too; the page re-reads it on each `change` or
// `human` event (D42). The passkey step is checked by the server ledger's own `verify` (D36).
/// <reference types="vite/client" />
import "@ashiato/elements/tokens.css";
import { connect } from "@ashiato/elements";
import "@ashiato/elements/on-hold";
import type { ConnectOptions } from "@ashiato/elements";
import type { ChangeRecord } from "@ashiato/core";
import { remoteLedger } from "@ashiato/remote/client";
import type { RemoteLedger } from "@ashiato/remote/client";
import { latestOnly } from "./latest.ts";
import { ORDER_CANCELLED_TEXT, orderCancelledBySite, orderDeclinedNote } from "@ashiato/example-grocery/order-guard";
import { b64u, confirmOptions, money, plural } from "./gate.ts";

declare global {
  interface Window {
    mcpSite: { remote: RemoteLedger | null; ready: Promise<void> };
  }
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T & { error?: string }> {
  const res = await fetch(
    path,
    body === undefined
      ? { credentials: "same-origin" }
      : {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );

  const json = await res.json().catch(() => ({ error: `The store answered ${res.status}` }));

  return res.ok ? json : { ...json, error: json.error ?? `The store answered ${res.status}` };
}

/* ---------- Sign-in: the only gate for the person's routes is the cookie it sets ---------- */
$("signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = await api("/signin", { code: $<HTMLInputElement>("signin-code").value.trim() });

  if (r.error) {
    $("signin-status").textContent = `Couldn't sign in: ${r.error}`;

    return;
  }

  location.reload();
});

/* ---------- Passkey enrolment: the terminal code, never during a run ---------- */
$("passkey-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("passkey-status");
  status.textContent = "Creating a passkey…";

  const o = await api<{
    challenge: string;
    user: { id: string; name: string; displayName: string };
    excludeCredentials?: { id: string }[];
  }>("/api/passkey/register-options", { code: $<HTMLInputElement>("enrol-code").value.trim() });

  if (o.error) {
    status.textContent = `Couldn't create a passkey: ${o.error}`;

    return;
  }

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
  } catch (err) {
    status.textContent = `No passkey was created${err instanceof Error ? ` (${err.name})` : ""}.`;

    return;
  }

  const r = cred.response as AuthenticatorAttestationResponse;

  const res = await api("/api/passkey/register", {
    response: {
      id: cred.id,
      rawId: b64u(new Uint8Array(cred.rawId)),
      type: cred.type,
      clientExtensionResults: cred.getClientExtensionResults(),
      response: {
        clientDataJSON: b64u(new Uint8Array(r.clientDataJSON)),
        attestationObject: b64u(new Uint8Array(r.attestationObject)),
        transports: r.getTransports?.() ?? [],
      },
    },
  });

  status.textContent = res.error
    ? `Couldn't create a passkey: ${res.error}`
    : "Passkey created. You can use it to confirm orders.";

  if (!res.error) {
    $("passkey-form").hidden = true;
    $("passkey-have").hidden = false;
  }
});

/* ---------- The cart, re-read from the server on every ledger event ---------- */
interface Line {
  sku: string;
  qty: number;
  name: string;
  unit: string;
  price: number;
}

interface Placed {
  recordId: string;
  lines: { sku: string; qty: number }[];
  total: number;
}

/** One `<li>` per line, keyed by sku: `ashi-mark`'s child stays the same element, only its text changes. */
const rows = new Map<string, HTMLLIElement>();

type CartReply = { lines: Line[]; placed: Placed[]; error?: string };

/** Re-reads the cart; only the newest read's answer is drawn, so an older reply never overwrites a newer one. */
const renderCart = latestOnly(() => api<CartReply>("/api/cart"), drawCart);

function drawCart(cart: CartReply): void {
  if (cart.error) return;
  const list = $("cart");
  const seen = new Set<string>();

  for (const l of cart.lines) {
    seen.add(l.sku);
    let li = rows.get(l.sku);

    if (!li) {
      li = document.createElement("li");
      const mark = document.createElement("ashi-mark");
      mark.setAttribute("target", `line-${l.sku}`);
      const text = document.createElement("span");
      mark.append(text);
      li.append(mark);
      rows.set(l.sku, li);
    }

    const text = li.querySelector("ashi-mark > span")!;
    const want = `${l.name} · ${l.qty} ${l.unit} · ${money(l.price * l.qty)}`;

    if (text.textContent !== want) text.textContent = want;

    if (li.parentElement !== list) list.append(li);
  }

  for (const [sku, li] of rows)
    if (!seen.has(sku)) {
      li.remove();
      rows.delete(sku);
    }

  $("cart-empty").hidden = cart.lines.length > 0;
  const placed = $("placed");

  const items = cart.placed.map(
    (p) =>
      `${plural(
        p.lines.reduce((n, x) => n + x.qty, 0),
        "item",
      )} · ${money(p.total)}`,
  );

  const key = JSON.stringify(items);

  if (placed.dataset.key !== key) {
    placed.dataset.key = key;
    placed.replaceChildren(
      ...(items.length ? items : ["None yet."]).map((t) =>
        Object.assign(document.createElement("li"), { textContent: t }),
      ),
    );
  }
}

/** D45: whether a declined order was declined by the server because the person undid something in its run. */
let cancelledBySite: (r: ChangeRecord) => boolean = () => false;

const options: ConnectOptions = {
  markText: (recs) =>
    recs.some((r) => r.action === "cart.substitute")
      ? "Substituted by agent"
      : recs.some((r) => r.action === "cart.add")
        ? "Added by agent"
        : "Changed by agent",
  announce: {
    batch: (s, b) =>
      `${b.actor.name} made ${plural(s.applied, "change")} to your cart.${s.flagged ? ` ${s.flagged} to check.` : ""}${s.pending ? " Checkout is waiting for you." : ""}`,
    human: (kind, r, d) =>
      ({
        revert: `Undone: ${r.summary}.`,
        "revert-all": d.kind === "revert-all" ? `Undone: ${plural(d.records.length, "change")}.` : "",
        keep: `Kept: ${r.summary}.`,
        confirm: "Order placed.",
        decline: cancelledBySite(r) ? ORDER_CANCELLED_TEXT : "Order not placed. Your cart is unchanged.",
      })[kind],
  },
  review: { gotoLabel: () => "Review order", declinedNote: orderDeclinedNote },
  confirm: confirmOptions((r) => cancelledBySite(r)),
};

async function start(session: { passkey?: boolean }): Promise<void> {
  $("shop").hidden = false;

  if (session.passkey) {
    $("passkey-form").hidden = true;
    $("passkey-have").hidden = false;
  }

  const remote = remoteLedger("/ashiato");
  window.mcpSite.remote = remote;
  cancelledBySite = orderCancelledBySite(remote);
  connect(remote, options);

  for (const type of ["change", "human", "batchend"]) remote.addEventListener(type, () => void renderCart());
  await remote.ready;
  await renderCart();

  // A link from the MCP panel lands on #gate: show the person the confirm step.
  if (location.hash === "#gate") $("gate").scrollIntoView();
}

const ready = (async () => {
  const session = await api<{ signedIn: boolean; passkey?: boolean }>("/api/session");

  if (!session.signedIn) {
    $("signin").hidden = false;

    return;
  }

  await start(session);
})();

window.mcpSite = { remote: null, ready };
