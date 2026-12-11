// A history page: last week's run, stored in full and imported into a fresh Ledger (as
// `openBatch` from @ashiato/history does). Nothing runs. One change can still be undone, one is
// past its undo time, one was undone, one order is pending and one was declined. Each query string
// breaks exactly one rule of verifyRun's no-run mode.
import { Ledger } from "@ashiato/core";
import type { ChangeRecord } from "@ashiato/core";
import { connect } from "@ashiato/elements";

const BROKEN = [
  "no-focus", // nothing takes focus on load: the page's title should
  "no-state", // the past-undo record's "Final" note is blank, so its state isn't in text
  "read-only", // ashi-review actions="none": the undoable change can't be reached by keyboard
  "announces", // the page speaks on load
  "two-regions", // a second aria-live element
  "throws", // an uncaught error after load
] as const;

const query = new URLSearchParams(location.search);
const is = (b: (typeof BROKEN)[number]) => query.has(b);

const DAY = 24 * 60 * 60 * 1000;
const then = Date.now() - 7 * DAY;

const register = (l: Ledger) => {
  const noop = () => {};

  l.register("cart.add", { risk: "reversible", creates: true, apply: noop, revert: noop, undoForMs: 14 * DAY });
  l.register("order.place", { risk: "irreversible", apply: noop });
};

/** Last week's run, as the store kept it. */
async function stored(): Promise<ChangeRecord[]> {
  const first = new Ledger({ now: () => then });
  register(first);
  first.startBatch("Restock the kitchen", { kind: "agent", name: "Test agent", via: "fixture" });

  const add = (sku: string, label: string, extra = {}) =>
    first.record({
      action: "cart.add",
      target: { id: `line-${sku}`, label },
      before: { qty: 0 },
      after: { qty: 1 },
      summary: `Added ${label}`,
      ...extra,
    });

  await add("bread", "Sourdough loaf");
  await add("eggs", "Free-range eggs", { reversibleUntil: then + DAY });
  const milk = await add("milk", "Oat milk");
  await first.record({
    action: "order.place",
    target: { id: "order", label: "Checkout" },
    after: { slot: "saturday" },
    summary: "Place the order",
    expiresAt: Date.now() + DAY,
  });

  const second = await first.record({
    action: "order.place",
    target: { id: "order-2", label: "Second order" },
    after: { slot: "sunday" },
    summary: "Place a second order",
  });

  first.endBatch();
  await first.revert(milk.id);
  first.decline(second.id);

  return first.export({ batch: milk.batch, redact: (r) => r });
}

if (is("read-only")) document.querySelector("ashi-review")!.setAttribute("actions", "none");

if (is("two-regions")) {
  const extra = document.createElement("div");
  extra.setAttribute("aria-live", "polite");
  document.body.append(extra);
}

const ledger = new Ledger();

register(ledger);

ledger.import(await stored());

connect(ledger, is("no-state") ? { review: { finalItem: " " } } : {});

if (!is("no-focus")) document.getElementById("title")!.focus();

if (is("announces"))
  setTimeout(() => document.dispatchEvent(new CustomEvent("ashi-announce", { detail: "Welcome back" })), 150);

// Thrown on the checker's first key press: a timer could fire before a slow runner has started listening.
if (is("throws"))
  addEventListener(
    "keydown",
    () => {
      throw new Error("The history page failed after load");
    },
    { once: true },
  );

declare global {
  interface Window {
    historyFixture: { records(): ChangeRecord[] };
  }
}

window.historyFixture = { records: () => ledger.export() };
