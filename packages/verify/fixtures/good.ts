// A small shop on @ashiato/core and @ashiato/elements: one read, two reversible changes (one
// flagged) and one irreversible. Each query string breaks exactly one rule, so a fixture test can
// assert that verifyRun reports that check and no other.
import { Ledger } from "@ashiato/core";
import type { ChangeRecord, RecordInput } from "@ashiato/core";
import { connect } from "@ashiato/elements";

const BROKEN = [
  "unannounced", // no ashi-announcer
  "colour-only", // the badge is hidden and the site has no label of its own
  "hidden-badge", // the badge is there but hidden (display: none), so nothing says it in text
  "steal-focus", // an apply that focuses the cart
  "steal-restore", // an apply that focuses the cart, then puts focus back
  "no-review", // ashi-review missing
  "decoy-goto", // harness ashi-review with no confirm-href, plus a control elsewhere named "…: <summary>"
  "confirms", // a verify that accepts anything, and a script that confirms
  "two-regions", // a second aria-live element
  "region-text", // the live region ends up holding text that was never announced
  "no-label", // a changed line renders without its target label (its summary still names it)
  "throws", // an uncaught error after the run
  "chatty", // a human action during the run: its line, then the summary queued behind it
  "queued", // a human action right after the run: its line queued behind the summary
  "flag-unmarked", // the flagged mark's text lacks " · check this"
] as const;

type Broken = (typeof BROKEN)[number];

const query = new URLSearchParams(location.search);
const is = (b: Broken) => query.has(b);

const $ = (id: string) => document.getElementById(id)!;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

if (is("unannounced")) document.querySelector("ashi-announcer")!.remove();

if (is("no-review")) document.querySelector("ashi-review")!.remove();

if (is("two-regions")) {
  const extra = document.createElement("div");
  extra.setAttribute("aria-live", "polite");
  extra.className = "toast";
  document.body.append(extra);
}

// A site hides the badge with CSS (the element has no switch for it). `no-badge` is set per line below.
if (is("hidden-badge") || is("colour-only") || is("flag-unmarked")) {
  const style = document.createElement("style");
  style.textContent = `${is("hidden-badge") || is("colour-only") ? "" : ".no-badge "}.ashi-mark-badge { display: none; }`;
  document.head.append(style);
}

if (is("decoy-goto")) {
  const review = document.querySelector("ashi-review")!;
  review.setAttribute("surface", "harness");
  review.removeAttribute("confirm");
}

/* ---------- Site model ---------- */
let cart: { id: string; name: string }[] = [];

const ledger = new Ledger(is("confirms") ? { verify: () => true } : {});

const line = {
  risk: "reversible" as const,
  creates: true,
  apply: (r: ChangeRecord) => {
    cart.push({ id: r.target.id, name: r.target.label });

    if (is("steal-focus") || is("steal-restore")) $("cart").focus();

    if (is("steal-restore")) $("person").focus();
  },
  revert: (r: ChangeRecord) => {
    cart = cart.filter((l) => l.id !== r.target.id);
  },
};

ledger.register("history.read", { risk: "read" });

ledger.register("cart.add", line);

ledger.register("cart.substitute", line);

ledger.register("order.place", { risk: "irreversible", apply: () => {} });

const MARKS = { "cart.substitute": "Substituted by agent", "cart.add": "Added by agent" };

function render(): void {
  const applied = ledger.current().filter((r) => r.status === "applied");
  $("cart").innerHTML = cart
    .map((l) => {
      const name = is("no-label") && l.id === "line-almond" ? "Item" : l.name;
      const flagged = applied.some((r) => r.target.id === l.id && r.flag && !r.reviewed);

      const own =
        is("flag-unmarked") && flagged
          ? ` <span class="own-label">${esc(MARKS[applied.find((r) => r.target.id === l.id)!.action as keyof typeof MARKS])}</span>`
          : "";

      // With the badge hidden the site must show the provenance text itself; these fixtures don't, or drop the suffix.
      return `<li><ashi-mark target="${esc(l.id)}"${is("flag-unmarked") && flagged ? ' class="no-badge"' : ""}><span>${esc(name)}</span>${own}</ashi-mark></li>`;
    })
    .join("");
  const order = ledger.current().find((r) => r.risk === "irreversible");
  $("checkout-status").textContent = !order
    ? "Nothing to confirm."
    : order.status === "pending"
      ? "Checkout is waiting for you to confirm."
      : `Checkout: ${order.status}.`;
}

ledger.addEventListener("change", render);

connect(ledger, {
  text: {
    mark: MARKS,
    batch: (s, b) =>
      `${b.actor.name} made ${s.applied} changes. ${s.pending ? "Checkout is waiting for you." : ""}`.trim(),
    // ?confirms says nothing for its confirm. A spoken "confirm" line would be a second announcement
    // and fail announced-once too; silenced, the fixture proves that still-pending alone catches a
    // confirm the person never made (the quiet case is the dangerous one).
    human: (kind, r) => (is("confirms") && kind === "confirm" ? "" : `${kind}: ${r.summary}.`),
  },
});

/* ---------- Scripted agent run (fake tool calls, no model, no network) ---------- */
const SCRIPT: RecordInput[] = [
  { action: "history.read", target: { id: "history", label: "Past orders" }, after: null, summary: "Read past orders" },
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
    summary: "Swapped oat milk for Almond milk",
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
  const flagged = () => ledger.current().find((r) => r.flag)!;

  for (const input of SCRIPT) {
    await ledger.record(structuredClone(input));

    // A human action mid-run is announced at once; the run's summary then waits min-gap-ms behind it.
    if (is("chatty") && input.flag) ledger.keep(flagged().id);
  }

  ledger.endBatch();

  // The summary is announced at once; this line waits min-gap-ms behind it.
  if (is("queued")) ledger.keep(flagged().id);

  if (is("region-text"))
    setTimeout(() => {
      document.querySelector("ashi-announcer [aria-live]")!.textContent = "Something nobody announced";
    }, 50);

  if (is("decoy-goto")) {
    // A control that is not the record's go-to-confirm, but whose name ends in ": <summary>".
    const decoy = document.createElement("button");
    decoy.setAttribute("aria-label", "Details: Place the order");
    decoy.textContent = "Details";
    document.querySelector("ashi-review")!.shadowRoot!.append(decoy);
  }

  if (is("confirms")) {
    const order = ledger.current().find((r) => r.risk === "irreversible")!;
    ledger.challenge(order.id);
    await ledger.confirm(order.id, "the agent says yes");
  }

  if (is("throws"))
    setTimeout(() => {
      throw new Error("A handler failed after the run");
    }, 50);
}

declare global {
  interface Window {
    fixture: { run(): Promise<void>; records(): ChangeRecord[] };
  }
}

window.fixture = { run, records: () => ledger.export() };

render();
