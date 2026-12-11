/**
 * Story state comes from a real Ledger, the way a site gets it: register actions, run a batch,
 * record changes, act as the person. Stories never set state attributes themselves.
 *
 * Each story connects its own named ledger, so several stories on one docs page don't share one.
 * Nothing here can confirm: `verify` refuses every proof.
 */
import { Ledger } from "@ashiato/core";
import type { ChangeRecord } from "@ashiato/core";
import { connect } from "../src/index.js";
import type { ConnectOptions } from "../src/index.js";

let count = 0;

export interface Story {
  ledger: Ledger;
  /** The name to put in each element's `ledger` attribute. */
  name: string;
  /** Records by a short key. */
  records: Record<string, ChangeRecord>;
}

export const AGENT = { kind: "agent", name: "Shopping agent", via: "webmcp" } as const;

/** Site-written text, as the grocery example words it. */
export const TEXT: ConnectOptions = {
  markText: (recs) => (recs.some((r) => r.action === "cart.substitute") ? "Substituted by agent" : "Added by agent"),
  review: { gotoLabel: () => "Review order", reversibleNote: "Everything here can be undone until checkout." },
  confirm: {
    passkey: () => {
      throw new Error("No passkey in Storybook.");
    },
    title: () => "Your agent prepared this order",
    actionLabel: () => "Place order · $58.12",
  },
};

export interface Options {
  /** Add a substitution flagged for a look. */
  flagged?: boolean;
  /** Hold an order as pending (irreversible). */
  pending?: boolean;
  /** Leave the run going (`running`, `active`). */
  running?: boolean;
  /** While running, the agent is on this record's target. */
  active?: "eggs" | "milk";
  /** The person keeps the flagged substitution. */
  keep?: boolean;
  /** The agent looked around before, and between, its changes (grouped reads in the trail). */
  looked?: boolean;
}

/** The grocery story, cut to what a story needs. */
export async function grocery(opts: Options = {}): Promise<Story> {
  const name = `story-${++count}`;
  const ledger = new Ledger({ verify: () => false });
  ledger.register("cart.add", { risk: "reversible", creates: true, apply: () => {}, revert: () => {} });
  ledger.register("cart.substitute", { risk: "reversible", creates: true, apply: () => {}, revert: () => {} });
  ledger.register("order.place", { risk: "irreversible", apply: () => {} });
  ledger.register("store.search", { risk: "read" });
  connect(ledger, { ...TEXT, name });

  ledger.startBatch("Reorder my usual groceries", AGENT);
  const records: Record<string, ChangeRecord> = {};

  const look = async (n: number) => {
    if (!opts.looked) return;

    for (let i = 0; i < n; i++)
      await ledger.record({
        action: "store.search",
        target: { id: `search-${i}`, label: "Store" },
        after: null,
        summary: `Searched for item ${i + 1}`,
      });
  };

  await look(3);
  records.eggs = await ledger.record({
    action: "cart.add",
    target: { id: "line-eggs", label: "Free-range eggs" },
    before: { sku: "eggs", qty: 0 },
    after: { sku: "eggs", qty: 2 },
    summary: "Added Free-range eggs",
    afterText: "2 × dozen",
  });

  await look(4);

  if (opts.flagged) {
    records.milk = await ledger.record({
      action: "cart.substitute",
      target: { id: "line-almond-milk", label: "Almond milk" },
      before: { sku: "oat-milk", qty: 2 },
      after: { sku: "almond-milk", qty: 2 },
      summary: "Swapped oat milk for almond milk",
      beforeText: "2 × Oat milk",
      afterText: "2 × Almond milk",
      flag: { reason: "Oat milk is out of stock, so the agent picked almond milk." },
    });
  }

  await look(2);

  if (opts.pending) {
    records.order = await ledger.record({
      action: "order.place",
      target: { id: "order", label: "Order" },
      after: { total: 58.12 },
      summary: "Place the order",
      afterText: "Checkout",
    });
  }

  if (opts.running) {
    const r = opts.active && records[opts.active];
    ledger.setActive(r ? r.target : null);
  } else {
    ledger.endBatch();
  }

  if (opts.keep && records.milk) ledger.keep(records.milk.id);

  return { ledger, name, records };
}

const DAY = 24 * 60 * 60 * 1000;

/** The grocery actions, as the site's code registers them on every ledger it makes. */
function register(ledger: Ledger): void {
  ledger.register("cart.add", {
    risk: "reversible",
    creates: true,
    apply: () => {},
    revert: () => {},
    undoForMs: 14 * DAY,
  });
  ledger.register("cart.substitute", {
    risk: "reversible",
    creates: true,
    apply: () => {},
    revert: () => {},
    undoForMs: 14 * DAY,
  });
  ledger.register("order.place", { risk: "irreversible", apply: () => {} });
}

/**
 * A run from last week, as the person finds it when they come back: recorded in one ledger, stored in
 * full, then imported into a fresh one (as `openBatch` from `@ashiato/history` does). One change is
 * past its undo time and shows as final, one was undone then, one can still be undone.
 */
export async function lastWeek(): Promise<Story> {
  const name = `story-${++count}`;
  const then = Date.now() - 7 * DAY;
  const first = new Ledger({ verify: () => false, now: () => then });
  register(first);
  first.startBatch("Reorder my usual groceries", AGENT);
  const records: Record<string, ChangeRecord> = {};
  records.eggs = await first.record({
    action: "cart.add",
    target: { id: "line-eggs", label: "Free-range eggs" },
    before: { sku: "eggs", qty: 0 },
    after: { sku: "eggs", qty: 2 },
    summary: "Added Free-range eggs",
    afterText: "2 × dozen",
  });
  records.bread = await first.record({
    action: "cart.add",
    target: { id: "line-bread", label: "Sourdough loaf" },
    before: { sku: "bread", qty: 0 },
    after: { sku: "bread", qty: 1 },
    summary: "Added Sourdough loaf",
    afterText: "1 loaf",
    reversibleUntil: then + DAY, // the site allowed a day for this one
  });
  records.milk = await first.record({
    action: "cart.substitute",
    target: { id: "line-almond-milk", label: "Almond milk" },
    before: { sku: "oat-milk", qty: 2 },
    after: { sku: "almond-milk", qty: 2 },
    summary: "Swapped oat milk for almond milk",
    beforeText: "2 × Oat milk",
    afterText: "2 × Almond milk",
  });
  first.endBatch();
  await first.revert(records.milk.id);
  const stored = first.export({ batch: records.eggs.batch, redact: (r) => r });

  const ledger = new Ledger({ verify: () => false });
  register(ledger);
  ledger.import(stored);
  connect(ledger, { ...TEXT, name });

  return { ledger, name, records };
}

/** An element from markup, after the story's ledger is connected. */
export function html(markup: string): HTMLElement {
  const t = document.createElement("template");
  t.innerHTML = markup.trim();
  const wrap = document.createElement("div");
  wrap.className = "ashi-story";
  wrap.append(t.content);

  return wrap;
}
