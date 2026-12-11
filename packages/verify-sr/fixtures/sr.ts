// A small shop on @ashiato/core and @ashiato/elements for the screen-reader e2e test: two reversible
// changes and one irreversible, recorded slowly enough (STEP_MS apart) that anything a broken page says
// during the run is spoken during it. Each query string breaks exactly one thing a screen reader would
// hear, so the spec can assert that transcriptCheck reports that check and no other.
import { Ledger } from "@ashiato/core";
import type { ChangeRecord, RecordInput } from "@ashiato/core";
import { connect } from "@ashiato/elements";
import { summaryText } from "./summary.js";

const BROKEN = [
  "unannounced", // no ashi-announcer: the summary is never spoken
  "doubled", // a site toast (its own live region) repeats the summary after the announcer
  "chatty", // a site live region that speaks each change during the run
  "unnamed-undo", // ashi-review's Undo buttons lose their item: the name is a bare "Undo"
] as const;

type Broken = (typeof BROKEN)[number];

const query = new URLSearchParams(location.search);
const is = (b: Broken) => query.has(b);

const STEP_MS = 700;
const $ = (id: string) => document.getElementById(id)!;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

if (is("unannounced")) document.querySelector("ashi-announcer")!.remove();

/** The broken variants' own live region (the kind of toast a site might add next to Ashiato). */
let toast: HTMLElement | null = null;

if (is("doubled") || is("chatty")) {
  toast = document.createElement("div");
  toast.setAttribute("aria-live", "polite");
  toast.className = "toast";
  document.body.append(toast);
}

if (is("unnamed-undo")) {
  // Strip the item from each Undo's accessible name whenever ashi-review sets it.
  const root = document.querySelector("ashi-review")!.shadowRoot!;

  const strip = () => {
    for (const b of root.querySelectorAll("button[aria-label^='Undo:']")) b.setAttribute("aria-label", "Undo");
  };

  new MutationObserver(strip).observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-label"],
  });
}

/* ---------- Site model ---------- */
let cart: { id: string; name: string }[] = [];
const ledger = new Ledger();

const line = {
  risk: "reversible" as const,
  creates: true,
  apply: (r: ChangeRecord) => {
    cart.push({ id: r.target.id, name: r.target.label });
  },
  revert: (r: ChangeRecord) => {
    cart = cart.filter((l) => l.id !== r.target.id);
  },
};

ledger.register("cart.add", line);

ledger.register("cart.substitute", line);

ledger.register("order.place", { risk: "irreversible", apply: () => {} });

function render(): void {
  $("cart").innerHTML = cart
    .map((l) => `<li><ashi-mark target="${esc(l.id)}"><span>${esc(l.name)}</span></ashi-mark></li>`)
    .join("");
  const order = ledger.current().find((r) => r.risk === "irreversible");
  $("checkout-status").textContent = !order
    ? "Nothing to confirm."
    : order.status === "pending"
      ? "Checkout is waiting for you to confirm."
      : `Checkout: ${order.status}.`;
}

ledger.addEventListener("change", (e) => {
  render();
  const r = (e as CustomEvent<ChangeRecord>).detail;

  if (is("chatty") && ledger.batch?.running && toast) toast.textContent = r.summary;
});

connect(ledger, {
  markText: () => "Added by agent",
  announce: { batch: (s) => summaryText(s.applied, s.pending), human: (kind, r) => `${kind}: ${r.summary}.` },
});

if (is("doubled")) {
  // Well after the announcer's message, so the reader speaks both.
  ledger.addEventListener("batchend", () => {
    const s = ledger.summary();
    setTimeout(() => {
      toast!.textContent = summaryText(s.applied, s.pending);
    }, 1500);
  });
}

/* ---------- Scripted agent run (fake tool calls, no model, no network) ---------- */
const SCRIPT: RecordInput[] = [
  {
    action: "cart.add",
    target: { id: "line-bread", label: "Sourdough loaf" },
    before: { qty: 0 },
    after: { qty: 1 },
    summary: "Added Sourdough loaf",
    afterText: "1 loaf",
  },
  {
    action: "cart.substitute",
    target: { id: "line-almond", label: "Almond milk" },
    before: { qty: 0 },
    after: { qty: 2 },
    summary: "Swapped oat milk for almond milk",
    beforeText: "2 × oat",
    afterText: "2 cartons",
    flag: { reason: "Oat milk was out of stock." },
  },
  {
    action: "order.place",
    target: { id: "order", label: "Checkout" },
    after: { slot: "saturday" },
    summary: "Place the order",
    afterText: "Saturday delivery",
  },
];

async function run(): Promise<void> {
  ledger.startBatch("Restock the kitchen", { kind: "agent", name: "Test agent", via: "fixture" });

  for (const input of SCRIPT) {
    await new Promise((r) => setTimeout(r, STEP_MS));
    await ledger.record(structuredClone(input));
  }

  await new Promise((r) => setTimeout(r, STEP_MS));
  ledger.endBatch();
}

declare global {
  interface Window {
    srFixture: { run(): Promise<void>; records(): ChangeRecord[] };
  }
}

window.srFixture = { run, records: () => ledger.export() };

render();
