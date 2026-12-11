/// <reference types="vite/client" />
import { Ledger } from "@ashiato/core";
import type { Challenge, ChangeRecord } from "@ashiato/core";
import { connect } from "@ashiato/elements";
import "@ashiato/elements/on-hold";
import type { ConnectOptions, PasskeyRequestOptions, TmReview } from "@ashiato/elements";
import { webmcp } from "@ashiato/webmcp";
import type { ToolResult } from "@ashiato/webmcp";
import {
  ORDER_CANCELLED_OUTCOME,
  ORDER_CANCELLED_TEXT,
  declineOrderOnUndo,
  orderCancelledBySite,
  orderDeclinedNote,
} from "./order-guard.js";
import { groceryTools, orderItems, orderText } from "./tools.js";
import type { OrderAfter, Store } from "./tools.js";
import { plainTools, registerPlainTools } from "./plain-tools.js";
import type { PlainMode } from "./plain-tools.js";

const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

const money = (n: number) => "$" + n.toFixed(2);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* ================= Site model (cart) ================= */
type Product = { name: string; price: number; unit: string };

type Line = { sku: string; qty: number };

const CATALOG: Record<string, Product> = {
  sourdough: { name: "Sourdough loaf", price: 6.5, unit: "loaf" },
  eggs: { name: "Free-range eggs", price: 5.99, unit: "dozen" },
  spinach: { name: "Baby spinach", price: 3.49, unit: "bag" },
  yogurt: { name: "Greek yogurt", price: 4.79, unit: "tub" },
  coffee: { name: "Coffee beans, medium", price: 16.0, unit: "bag" },
  bananas: { name: "Bananas", price: 1.99, unit: "bunch" },
  "almond-milk": { name: "Almond milk", price: 4.29, unit: "carton" },
  "oat-milk": { name: "Oat milk", price: 4.49, unit: "carton" },
};

const product = (sku: string) => CATALOG[sku]!;
let cart: Line[] = [];
let orderPlaced = false;
const cartTotal = () => cart.reduce((s, l) => s + product(l.sku).price * l.qty, 0);

/* ================= Ledger ================= */
// The core has no reset, so every run (and Clear cart) starts a fresh ledger and reconnects the elements.
let ledger: Ledger;

const markText: ConnectOptions["markText"] = (recs) => {
  const kinds = recs.map((r) => r.action);

  if (kinds.includes("cart.substitute")) return "Substituted by agent";

  if (kinds.includes("cart.add"))
    return kinds.includes("cart.setQty") ? "Added by agent · quantity changed" : "Added by agent";

  if (kinds.includes("cart.setQty")) return "Quantity changed by agent";

  return "Changed by agent";
};

/** D45: the current ledger's guard (an undo declines its run's pending order) and the matching words. */
let guard: ReturnType<typeof declineOrderOnUndo> | undefined;
let cancelledBySite: (r: ChangeRecord) => boolean = () => false;

const announce: ConnectOptions["announce"] = {
  batch: (s, b) => {
    let m = `${b.actor.name} made ${plural(s.applied, "change")} to your cart.`;

    if (s.flagged) m += ` ${s.flagged} need${s.flagged === 1 ? "s" : ""} your review.`;

    if (s.pending) m += " Checkout is waiting for you.";

    return m;
  },
  human: (kind, r, d) =>
    ({
      revert: `Undone: ${r.summary}.`,
      "revert-all":
        d.kind === "revert-all"
          ? `Undone: ${plural(d.records.length, "change")}.${d.failed ? ` ${d.failed.record.summary} could not be undone.` : ""}`
          : "",
      keep: `Kept: ${r.summary}.`,
      confirm: "Order placed.",
      decline: cancelledBySite(r) ? ORDER_CANCELLED_TEXT : "Order not placed. Your cart is unchanged.",
    })[kind],
};

/** ashi-review's words are the site's. The harness link names the brand at render time, so a brand switch calls refresh(). */
const review = (): ConnectOptions["review"] => ({
  reversibleNote: "Everything here can be undone until checkout.",
  finalNote: "Order placed. These changes are final.",
  gotoLabel: () => "Review order",
  harnessLink: () => `Open ${brandName()} to confirm`,
  declinedNote: orderDeclinedNote,
});

/** Only for a fresh ledger: connecting again resets the binding's active target. */
const connectElements = () => connect(ledger, { markText, announce, review: review(), confirm: confirmText() });

function freshLedger(): void {
  // A handler that never settles gives up after 10 s and releases its lock, instead of holding it for good.
  // `verify` asks the site's server, which checks the passkey assertion (server/webauthn.ts).
  ledger = new Ledger({ verify, stepTimeoutMs: 10_000 });
  guard?.dispose();
  guard = declineOrderOnUndo(ledger);
  cancelledBySite = orderCancelledBySite(ledger);
  // The grocery tools register their actions on this ledger through the WebMCP bridge (src/tools.ts).
  // Each fresh ledger gets a fresh bridge; the previous bridge's tools are unregistered first.
  tools?.controller.abort();
  plainController?.abort();

  if (PLAIN) {
    // `?plain` (token report only): the same tools without the bridge, so nothing reaches the ledger.
    plainController = new AbortController();
    registerPlainTools(plainTools(store, PLAIN, renderCart), plainController.signal);
  } else {
    const bridge = webmcp(ledger, {
      actor: { kind: "agent", name: "Browser agent", via: "webmcp" },
      intent: "Agent session",
      idleMs: AGENT_IDLE_MS,
    });

    const controller = new AbortController();
    tools = { ...groceryTools(bridge, store, { notice: () => guard?.notice() ?? "" }), controller };
    void bridge.register(tools.tools, { signal: controller.signal });
  }

  // The server refuses passkey registration while a run is going.
  ledger.addEventListener("batchstart", () => void api("/api/run", { running: true }));
  ledger.addEventListener("batchend", () => void api("/api/run", { running: false }));
  ledger.addEventListener("change", () => {
    renderCart();

    if (ledger.batch && !ledger.batch.running) updateAssistant();
  });

  // `?plain` has no Ashiato panels to connect (removed below).
  if (!PLAIN) connectElements();
}

function renderCart(): void {
  const ul = $("cart-list");

  if (!cart.length) ul.innerHTML = `<li class="empty">Your cart is empty.</li>`;
  else {
    ul.innerHTML = cart
      .map((l) => {
        const p = product(l.sku);

        return `<li><ashi-mark target="line-${l.sku}"><div class="line">
        <div><div class="line-name">${esc(p.name)}</div><div class="line-meta">${l.qty} × ${esc(p.unit)} · ${money(p.price)}</div></div>
        <div class="line-price">${money(p.price * l.qty)}</div></div></ashi-mark></li>`;
      })
      .join("");
  }

  $("cart-total").textContent = money(cartTotal());
}

/* ================= Passkey (the site's own UI and server calls) ================= */
// ashi-confirm and ashi-presence come from @ashiato/elements. The site supplies their words and the
// passkey options; its server (server/webauthn.ts) checks the assertion and places the order.
const irreversible = (l: Ledger) => l.current().find((r) => r.risk === "irreversible");

/** POSTs JSON to the example's server. Refusals come back as `{ error }` with a 4xx status. */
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

/** The site's "Create a passkey" step. Not part of ashi-confirm; the server refuses it during a run or once the session has one. */
async function createPasskey(): Promise<void> {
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
  } catch (e) {
    status.textContent = `No passkey was created${e instanceof Error ? ` (${e.name})` : ""}.`;

    return;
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

  status.textContent = res.error
    ? `Couldn't create a passkey: ${res.error}`
    : "Passkey created. You can use it to confirm orders.";
}

$("passkey-create").addEventListener("click", () => void createPasskey());

/** ashi-confirm's hook: the server issues its own WebAuthn challenge, bound to this record and the ledger's challenge. */
const passkey: NonNullable<ConnectOptions["confirm"]>["passkey"] = async (c, r) => {
  const o = await api<PasskeyRequestOptions>("/api/passkey/auth-options", {
    recordId: r.id,
    content: c.content,
    nonce: c.nonce,
  });

  if (o.error) throw new Error(o.error);

  return o;
};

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

/** `place_order`'s execute at confirm: the server places the order, only with a verified assertion for this record. Idempotent by record id. */
async function placeOrder(r: ChangeRecord): Promise<void> {
  const res = await api<{ placed: boolean }>("/api/order", { recordId: r.id });

  if (!res.placed) throw new Error(res.error ?? "The store didn't place the order");
  orderPlaced = true;
}

// What the person approves is the order as the agent asked for it (the record's `after`), not the live cart.
const orderTotal = (r: ChangeRecord) => (r.after as OrderAfter).total;

const confirmText = (): ConnectOptions["confirm"] => ({
  passkey,
  title: () => "Your agent prepared this order",
  summary: (r) =>
    `${orderText(r.after as OrderAfter)}, delivered Saturday 9–11am to your saved address. Prepared by ${r.actor.name} for “${r.intent}”.`,
  items: (r) => orderItems(r.after as OrderAfter),
  actionLabel: (r) => `Place order · ${money(orderTotal(r))}`,
  verifyNote: "Verify it's you with your passkey. Your agent can't do this step for you.",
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
});
// ashi-presence's words: the generic defaults with scope="your cart" are the site's wording already.

/* ================= Simulated agent (WebMCP-style tools, no model) ================= */
const agentLog = $("agent-log");
const srLog = $("sr-log");

const logAgent = (call: string, result: string, cls = "") => {
  const li = document.createElement("li");
  li.innerHTML = `<span class="call">${esc(call)}</span><br><span class="${cls}">→ ${esc(result)}</span>`;
  agentLog.append(li);
  agentLog.scrollTop = agentLog.scrollHeight;
};

document.addEventListener("ashi-announce", (e) => {
  const li = document.createElement("li");
  li.textContent = "“" + (e as CustomEvent<string>).detail + "”";
  srLog.append(li);
  srLog.scrollTop = srLog.scrollHeight;
});

/* The site's cart, as the grocery tools (src/tools.ts) see it. */
const OUT_OF_STOCK = new Set(["oat-milk"]);

const store: Store = {
  product: (sku) => CATALOG[sku],
  line: (sku) => cart.find((l) => l.sku === sku),
  lines: () => cart,
  add: (line) => {
    cart.push({ ...line });
  },
  remove: (sku) => {
    cart = cart.filter((l) => l.sku !== sku);
  },
  setQty: (sku, qty) => {
    const l = cart.find((x) => x.sku === sku);

    if (l) l.qty = qty;
  },
  placeOrder: (_order, record) => placeOrder(record),
  inStock: (sku) => !OUT_OF_STOCK.has(sku),
  pastOrders: (limit) =>
    `${Math.min(limit, 3)} past orders found: sourdough, eggs, spinach, Greek yogurt, coffee, bananas and oat milk most weeks.`,
};

/** A run the bridge starts for a real agent ends after this long with no calls. `?agentIdleMs=` shortens it for tests. */
const AGENT_IDLE_MS = (() => {
  const asked = Number(new URLSearchParams(location.search).get("agentIdleMs"));
  // Only the dev server (tests) honours it, and never below 100 ms.
  const dev = import.meta.env.DEV;

  return dev && Number.isFinite(asked) && asked > 0 ? Math.max(100, asked) : 45_000;
})();

let tools: (ReturnType<typeof groceryTools> & { controller: AbortController }) | undefined;

/**
 * `?plain` registers src/plain-tools.ts instead of the bridge tools, for the token report: `?plain`
 * gives terse results, `?plain=informative` results that describe the change. Dev server only.
 */
const PLAIN: PlainMode | null = (() => {
  const v = new URLSearchParams(location.search).get("plain");

  return import.meta.env.DEV && v !== null ? (v === "informative" ? "informative" : "terse") : null;
})();

let plainController: AbortController | undefined;

// A plain site has none of Ashiato's panels, so `?plain` removes them before anything connects.
if (PLAIN)
  document.querySelectorAll("ashi-review, ashi-presence, ashi-confirm, ashi-announcer").forEach((el) => el.remove());

/** Test hook, dev server only like `groceryExample.ledger()`: the pending order's frozen `after` (export() redacts it). */
if (import.meta.env.DEV) {
  (window as unknown as { groceryWebmcp: { pendingOrderAfter(): unknown } }).groceryWebmcp = {
    pendingOrderAfter: () => ledger.current().find((r) => r.risk === "irreversible" && r.status === "pending")?.after,
  };
}

const toolText = (r: ToolResult) => r.content.map((c) => c.text).join(" ");

/** The simulated agent calls the wrapped tools' execute: the same path a real WebMCP agent takes. */
async function call(name: string, args: Record<string, unknown>): Promise<void> {
  const res = await tools!.byName(name)!.execute(structuredClone(args));
  logAgent(
    `${name}(${JSON.stringify(args)})`,
    (res.isError ? "refused: " : "") + toolText(res),
    res.isError ? "refused" : "",
  );
}

const SCRIPT: [string, Record<string, unknown>][] = [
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

let runToken = 0;

async function runAgent(instant = false): Promise<void> {
  const token = ++runToken;
  cart = [];
  orderPlaced = false;
  freshLedger();
  const l = ledger;
  agentLog.innerHTML = "";
  srLog.innerHTML = "";
  $("asst-msg").textContent = "Working on it…";
  renderCart();
  l.startBatch("Reorder my usual groceries", { kind: "agent", name: "Shopping agent", via: "webmcp" });
  const delay = instant ? 0 : reduceMotion ? 120 : 650;

  const t = tools!;

  for (const [name, args] of SCRIPT) {
    if (token !== runToken) return;
    // The presence label shows what the agent is about to change while it "thinks".
    l.setActive(t.targetOf(name, args));

    if (delay) await new Promise((r) => setTimeout(r, delay));

    if (token !== runToken) return;
    await call(name, args);
  }

  l.setActive(null);
  l.endBatch();
  logAgent("review_cart_changes()", toolText(await t.byName("review_cart_changes")!.execute({})));
  updateAssistant();
}

function updateAssistant(): void {
  const s = ledger.summary();
  const p = irreversible(ledger);
  let t = `I added your usual items to your ${brandName()} cart (${plural(s.applied, "change")}).`;

  // The flagged lines come from the records' site-written reasons, never from a fixed string.
  const flagged = ledger
    .current()
    .filter((r) => r.flag && !r.reviewed && (r.status === "applied" || r.status === "pending"));

  if (flagged.length === 1) t += ` One thing to check: ${flagged[0]!.flag!.reason}`;
  else if (flagged.length > 1)
    t += ` ${flagged.length} things to check: ${flagged.map((r) => r.flag!.reason).join(" ")}`;

  if (p?.status === "pending") t += ` I can't place the order myself. ${brandName()} needs you to confirm it.`;

  if (p?.status === "confirmed") t = `Your order is placed. You confirmed it on ${brandName()}.`;

  if (p?.status === "declined") t = "You didn't place the order. Everything's still in your cart.";
  $("asst-msg").textContent = t;
}

// The agent tries to confirm. It has no passkey, so the ledger refuses.
$("agent-confirm").addEventListener("click", async () => {
  const p = irreversible(ledger);

  if (!p) return logAgent("confirm_order()", "nothing to confirm");

  if (p.status !== "pending") return logAgent("confirm_order()", `order is already ${p.status}`);
  const res = await ledger.confirm(p.id, "user-verification");
  logAgent("confirm_order()", res.ok ? "confirmed" : "refused: " + res.reason, "refused");
});

/* ================= Brand switch ================= */
const brandName = () => ($<HTMLInputElement>("brand-northwind").checked ? "Northwind Grocer" : "Fresh Market");

document.querySelectorAll<HTMLInputElement>('input[name="brand"]').forEach((radio) =>
  radio.addEventListener("change", () => {
    const nw = $<HTMLInputElement>("brand-northwind").checked;
    $("demo").classList.toggle("brand-fresh", !nw);
    $("demo").classList.toggle("brand-northwind", nw);
    $("site-logo").textContent = brandName();
    $("app-label").textContent = brandName() + " · MCP App";
    $("site-url").textContent = (nw ? "northwind.example" : "freshmarket.example") + "/cart";
    // Re-render with the brand's words (the harness link). Reconnecting would drop presence's active target mid-run.
    document.querySelectorAll<TmReview>("ashi-review").forEach((r) => r.refresh());

    if (ledger.batch && !ledger.batch.running) updateAssistant();
  }),
);

// The harness link (confirm-href="#gate") goes to the site's own confirm step. hashchange covers direct
// navigation; the click covers a second click, when the hash is already #gate and hashchange doesn't fire.
addEventListener("hashchange", () => {
  if (location.hash === "#gate") $("gate").focus();
});

document.addEventListener("click", (e) => {
  const a = e.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement);

  // After the link's own navigation, which would otherwise take focus back.
  if (a?.getAttribute("href")?.endsWith("#gate")) setTimeout(() => $("gate").focus());
});

$("replay").addEventListener("click", () => void runAgent(false));

$("reset").addEventListener("click", () => {
  runToken++;
  cart = [];
  orderPlaced = false;
  freshLedger();
  agentLog.innerHTML = "";
  srLog.innerHTML = "";
  $("asst-msg").textContent = "Ask me to reorder your groceries.";
  renderCart();
});

/**
 * Test hooks: run the scripted agent and read the redacted records. `ledger()` hands page script the
 * ledger, which is no more than an agent driving the page could reach; confirm.spec.ts uses it to show
 * that holding the ledger is not enough to confirm.
 */
declare global {
  interface Window {
    groceryExample: {
      run(): Promise<void>;
      records(): ChangeRecord[];
      agentText(): string;
      orderPlaced(): boolean;
      ledger?(): Ledger;
    };
  }
}

window.groceryExample = {
  run: () => runAgent(true),
  records: () => ledger.export(),
  agentText: () => ledger.toAgentText(),
  orderPlaced: () => orderPlaced,
};

// Dev server only (Playwright tests run it): a production build of the page has no ledger hook.
if (import.meta.env.DEV) window.groceryExample.ledger = () => ledger;

freshLedger();

renderCart();

// `?idle` loads the page without the opening run, so a test can snapshot the empty page first.
// `?plain` has no simulated agent's tools, so it never starts the opening run either.
if (!new URLSearchParams(location.search).has("idle") && !PLAIN) void runAgent(true);
