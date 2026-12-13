/// <reference types="vite/client" />
import { Ledger } from "@ashiato/core";
import type { ChangeRecord } from "@ashiato/core";
import { connect } from "@ashiato/elements";
import type { ConnectText } from "@ashiato/elements";
import { webmcp } from "@ashiato/webmcp";
import type { ToolResult } from "@ashiato/webmcp";
import { ORDER_CANCELLED_TEXT, declineOrderOnUndo, orderCancelledBySite, orderDeclinedNote } from "./order-guard.js";
import { groceryTools } from "./tools.js";
import type { Store } from "./tools.js";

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

/** D45: the current ledger's guard (an undo declines its run's pending order) and the matching words. */
let guard: ReturnType<typeof declineOrderOnUndo> | undefined;
let cancelledBySite: (r: ChangeRecord) => boolean = () => false;

/** The site's words for the elements. */
const text: ConnectText = {
  mark: {
    "cart.substitute": "Substituted by agent",
    "cart.add": "Added by agent",
    "cart.setQty": "Quantity changed by agent",
  },
  reversibleNote: "Everything here can be undone until checkout.",
  finalNote: "Order placed. These changes are final.",
  gotoLabel: "Review order",
  declinedNote: orderDeclinedNote,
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

/** Only for a fresh ledger: connecting again resets the binding's active target. */
const connectElements = () => connect(ledger, { text });

function freshLedger(): void {
  // A handler that never settles gives up after 10 s and releases its lock, instead of holding it for good.
  // `verify` refuses: the demo has no confirm step, so the order stays "Waiting for you" and nothing ever becomes confirmed.
  ledger = new Ledger({ verify: () => false, stepTimeoutMs: 10_000 });
  guard?.dispose();
  guard = declineOrderOnUndo(ledger);
  cancelledBySite = orderCancelledBySite(ledger);
  // The grocery tools register their actions on this ledger through the WebMCP bridge (src/tools.ts).
  // Each fresh ledger gets a fresh bridge; the previous bridge's tools are unregistered first.
  tools?.controller.abort();

  const bridge = webmcp(ledger, {
    actor: { kind: "agent", name: "Browser agent", via: "webmcp" },
    intent: "Agent session",
  });

  const controller = new AbortController();
  tools = { ...groceryTools(bridge, store, { notice: () => guard?.notice() ?? "" }), controller };
  void bridge.register(tools.tools, { signal: controller.signal });

  ledger.addEventListener("change", () => {
    renderCart();

    if (ledger.batch && !ledger.batch.running) updateAssistant();
  });

  connectElements();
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
  syncGate();
}

/* ================= The site's confirm step ================= */
// This demo has none: a real shop sends the person to its own confirm step to place the order.
const irreversible = (l: Ledger) => l.current().find((r) => r.risk === "irreversible");

/** The note is for a waiting order only, and is where the panel's go-to button and the harness link land. */
function syncGate(): void {
  $("gate").hidden = irreversible(ledger)?.status !== "pending";
}

document.addEventListener("ashi-review-goto", (e) => {
  e.preventDefault();
  $("gate").focus();
});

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
  placeOrder: async () => {
    orderPlaced = true;
  },
  inStock: (sku) => !OUT_OF_STOCK.has(sku),
  pastOrders: (limit) =>
    `${Math.min(limit, 3)} past orders found: sourdough, eggs, spinach, Greek yogurt, coffee, bananas and oat milk most weeks.`,
};

let tools: (ReturnType<typeof groceryTools> & { controller: AbortController }) | undefined;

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
    // The marks show what the agent is about to change while it "thinks".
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

const brandName = () => "Fresh Market";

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

/** Test hooks: run the scripted agent and read the redacted records. `ledger()` (dev server only) is for undo-order.spec.ts. */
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
if (!new URLSearchParams(location.search).has("idle")) void runAgent(true);
