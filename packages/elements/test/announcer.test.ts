import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ledger } from "@ashiato/core";
import { connect } from "../src/index.js";
import type { ConnectOptions } from "../src/index.js";
import { add, agent, confirmAsPerson, grocerLedger, mount, order, tick } from "./helpers.js";

let ledger: Ledger;
let off: () => void;
let heard: string[];
const onAnnounce = (e: Event) => heard.push((e as CustomEvent<string>).detail);

const use = (opts: ConnectOptions = {}) => {
  off?.();
  ledger = grocerLedger();
  off = connect(ledger, opts);

  return ledger;
};

beforeEach(() => {
  heard = [];
  document.addEventListener("ashi-announce", onAnnounce);
  use();
});

afterEach(() => {
  off();
  document.removeEventListener("ashi-announce", onAnnounce);
  document.body.replaceChildren();
});

const announcer = (attrs = 'min-gap-ms="40"') =>
  mount(`<ashi-announcer ${attrs}></ashi-announcer>`).firstElementChild as HTMLElement;

const region = (el: Element) => el.querySelector(".ashi-announcer-region");

/** Every live region in the document, shadow roots included. */
function liveRegions(root: Document | ShadowRoot = document): Element[] {
  const found: Element[] = [];

  for (const el of root.querySelectorAll("*")) {
    if (el.matches("[aria-live], [role=status], [role=alert], [role=log]")) found.push(el);

    if (el.shadowRoot) found.push(...liveRegions(el.shadowRoot));
  }

  return found;
}

async function run(l = ledger) {
  l.startBatch("Reorder my usual groceries", agent);
  l.setActive({ id: "line-eggs", label: "Free-range eggs" });
  const eggs = await l.record(add("eggs", "Free-range eggs"));
  const milk = await l.record(add("almond-milk", "Almond milk", { flag: { reason: "Oat milk was out of stock" } }));
  const o = await l.record(order);

  return { eggs, milk, o };
}

it("is light DOM with exactly one polite live region, and the element itself is not one", () => {
  const el = announcer();
  expect(el.shadowRoot).toBeNull();
  expect(el.hasAttribute("aria-live")).toBe(false);
  expect(liveRegions()).toEqual([region(el)]);
  expect(region(el)!.getAttribute("aria-live")).toBe("polite");
  expect(region(el)!.getAttribute("role")).toBe("status");
  expect(region(el)!.getAttribute("aria-atomic")).toBe("true");
});

it("is silent during a run", async () => {
  const el = announcer();
  await run();
  await tick(60);
  expect(heard).toEqual([]);
  expect(region(el)!.textContent).toBe("");
});

it("sends one summary when the run ends", async () => {
  const el = announcer();
  await run();
  ledger.endBatch();
  await tick(100);
  expect(heard).toEqual(["Shopping agent made 2 changes. 1 needs a look. 1 action is waiting for you to confirm."]);
  expect(region(el)!.textContent).toBe(heard[0]);
});

it("then one line per human action, spaced by min-gap-ms", async () => {
  const el = announcer('min-gap-ms="80"');
  const { eggs, milk, o } = await run();
  ledger.endBatch();
  ledger.keep(milk.id);
  await ledger.revert(eggs.id);
  await ledger.revert(eggs.id); // refused: nothing to announce
  await tick(20);
  expect(heard).toHaveLength(1);
  await tick(250);
  expect(heard.slice(1)).toEqual(["Kept: Added Almond milk.", "Undone: Added Free-range eggs."]);
  await confirmAsPerson(ledger, o);
  await tick(100);
  expect(heard.at(-1)).toBe("Confirmed: Place the order.");
  expect(heard).toHaveLength(4);
  expect(region(el)!.textContent).toBe("Confirmed: Place the order.");
});

it("waits to answer the person until the page's own live regions are quiet, and never past 2 s", async () => {
  announcer();
  // A store theme's cart count: its own status region, outside Ashiato.
  const count = document.createElement("span");
  count.setAttribute("role", "status");
  document.body.append(count);
  const { eggs, milk } = await run();
  ledger.endBatch();
  await tick(20);
  heard = [];
  count.textContent = "Total items in cart: 2";
  await ledger.revert(eggs.id);
  await tick(300);
  expect(heard).toEqual([]);
  await tick(450);
  expect(heard).toEqual(["Undone: Added Free-range eggs."]);

  // A region that keeps talking doesn't hold the line back for long.
  heard = [];
  const chatter = setInterval(() => (count.textContent = String(Math.random())), 100);
  await tick(150);
  ledger.keep(milk.id);
  await tick(1500);
  expect(heard).toEqual([]);
  await tick(700);
  clearInterval(chatter);
  expect(heard).toEqual(["Kept: Added Almond milk."]);
});

it("says the same line again when it repeats", async () => {
  const el = announcer();
  ledger.startBatch("a", agent);
  ledger.endBatch();
  await tick(60);
  ledger.startBatch("a", agent);
  ledger.endBatch();
  await tick(150);
  expect(heard).toEqual(["Shopping agent made no changes.", "Shopping agent made no changes."]);
  expect(region(el)!.textContent).toBe("Shopping agent made no changes.");
});

it("uses the site's words, and an empty line says nothing", async () => {
  use({
    text: {
      batch: (s, b) => `${b.actor.name} made ${s.applied} changes to your cart.`,
      human: (kind, r) => (kind === "keep" ? "" : `Removed ${r.target.label}.`),
    },
  });
  announcer();
  const { eggs, milk } = await run();
  ledger.endBatch();
  ledger.keep(milk.id);
  await ledger.revert(eggs.id);
  await tick(200);
  expect(heard).toEqual(["Shopping agent made 2 changes to your cart.", "Removed Free-range eggs."]);
});

it("a second announcer for the same ledger stays silent and warns", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  const root = mount(
    `<ashi-announcer min-gap-ms="40"></ashi-announcer><ashi-announcer min-gap-ms="40"></ashi-announcer>`,
  );

  expect(liveRegions()).toHaveLength(1);
  expect(warn).toHaveBeenCalledOnce();
  ledger.startBatch("a", agent);
  ledger.endBatch();
  await tick(60);
  expect(heard).toHaveLength(1);
  // When the speaking one leaves, the other takes over.
  root.firstElementChild!.remove();
  expect(liveRegions()).toHaveLength(1);
  ledger.startBatch("b", agent);
  ledger.endBatch();
  await tick(60);
  expect(heard).toHaveLength(2);
  warn.mockRestore();
});

it("an announcer for a named ledger speaks only for that ledger", async () => {
  const other = grocerLedger();
  const offOther = connect(other, { name: "admin" });
  mount(`<ashi-announcer min-gap-ms="40" ledger="admin"></ashi-announcer>`);
  ledger.startBatch("a", agent);
  ledger.endBatch();
  other.startBatch("b", agent);
  other.endBatch();
  await tick(60);
  expect(heard).toEqual(["Shopping agent made no changes."]);
  offOther();
});

it('politeness="assertive" makes the region assertive', () => {
  const el = announcer('politeness="assertive"');
  expect(region(el)!.getAttribute("aria-live")).toBe("assertive");
  expect(region(el)!.getAttribute("role")).toBe("alert");
});

it("keeps speaking after the ledger is swapped, through the same region", async () => {
  const el = announcer();
  const first = region(el);
  use();
  // A region inserted just before it speaks may not be read, so it is kept, not recreated.
  expect(region(el)).toBe(first);
  ledger.startBatch("a", agent);
  ledger.endBatch();
  await tick(60);
  expect(heard).toEqual(["Shopping agent made no changes."]);
});

it("says one line for Undo all, however many records it reverted", async () => {
  announcer();
  const { eggs } = await run();
  await ledger.record(add("bread", "Sourdough loaf"));
  ledger.endBatch();
  await tick(60);
  heard = [];
  expect(await ledger.revertAll()).toMatchObject({ ok: true, reverted: 3 });
  await tick(200);
  expect(heard).toEqual(["Undid 3 changes."]);
  expect(ledger.get(eggs.id)!.status).toBe("reverted");
});

it("Undo all of one change says the singular, and a stop part way names the record that stayed", async () => {
  let fail = "";

  const l = grocerLedger({
    revert: (r) => {
      if (r.id === fail) throw new Error("gone");
    },
  });

  off();
  ledger = l;
  off = connect(l);
  announcer();
  l.startBatch("Reorder", agent);
  const eggs = await l.record(add("eggs", "Free-range eggs"));
  await l.record(add("bread", "Sourdough loaf"));
  l.endBatch();
  await tick(60);
  heard = [];
  fail = eggs.id;
  await l.revertAll();
  await tick(100);
  expect(heard).toEqual(["Undid 1 change. Couldn't undo Added Free-range eggs."]);
});

it("lets the site word Undo all through text.human's detail", async () => {
  use({
    text: {
      human: (kind, record, d) =>
        d.kind === "revert-all" ? `Removed ${d.records.length} items.` : `${kind}: ${record.summary}`,
    },
  });
  announcer();
  await run();
  ledger.endBatch();
  await tick(60);
  heard = [];
  await ledger.revertAll();
  await tick(100);
  expect(heard).toEqual(["Removed 2 items."]);
});

it("defaultHumanText words a revert-all without detail as all changes, not one record", async () => {
  const { defaultHumanText } = await import("../src/announcer.js");
  const { eggs } = await run();
  expect(defaultHumanText("revert-all", eggs)).toBe("Undone: all changes.");
  expect(defaultHumanText("revert", eggs)).toBe("Undone: Added Free-range eggs.");
});

it("says one line when ashi-review reports a refused undo, keep or Undo all, through the same queue", async () => {
  const l = grocerLedger({
    revert: () => {
      throw new Error("the shop is offline");
    },
  });

  off();
  ledger = l;
  off = connect(l);
  const host = mount(`<ashi-announcer min-gap-ms="40"></ashi-announcer><ashi-review></ashi-review>`);
  const rev = host.querySelector("ashi-review")!;
  l.startBatch("Reorder", agent);
  const eggs = await l.record(add("eggs", "Free-range eggs"));
  l.endBatch();
  await tick(60);
  heard = [];
  rev.shadowRoot!.querySelector<HTMLElement>(`[data-act="undo"][data-id="${eggs.id}"]`)!.click();
  await tick(10);
  rev.dispatchEvent(
    new CustomEvent("ashi-review-refused", {
      bubbles: true,
      composed: true,
      detail: { kind: "keep", id: eggs.id, reason: "Already kept" },
    }),
  );
  rev.dispatchEvent(
    new CustomEvent("ashi-review-refused", {
      bubbles: true,
      composed: true,
      detail: { kind: "revert-all", reason: "Nothing to undo" },
    }),
  );
  await tick(200);
  expect(heard).toEqual([
    "Couldn't undo: Added Free-range eggs. Undo failed: the shop is offline",
    "Couldn't keep: Added Free-range eggs. Already kept",
    "Undo all didn't run: Nothing to undo",
  ]);
});

it("speaks for refusals only from a ashi-review on its own ledger", async () => {
  const other = grocerLedger();
  const offOther = connect(other, { name: "admin" });
  use();

  const host = mount(
    `<ashi-announcer min-gap-ms="40"></ashi-announcer><ashi-review ledger="admin"></ashi-review><ashi-review></ashi-review><div class="not-review"></div>`,
  );

  const [adminReview, mine] = [...host.querySelectorAll("ashi-review")];
  const { eggs } = await run();
  ledger.endBatch();
  await tick(60);
  heard = [];

  const refuse = (src: Element, detail: object) =>
    src.dispatchEvent(new CustomEvent("ashi-review-refused", { bubbles: true, composed: true, detail }));

  refuse(adminReview!, { kind: "revert", id: eggs.id, reason: "x" });
  refuse(host.querySelector(".not-review")!, { kind: "revert", id: eggs.id, reason: "x" });
  refuse(mine!, { kind: "revert", id: eggs.id, reason: "offline" });
  refuse(mine!, { kind: "revert-all", reason: "busy" });
  await tick(200);
  expect(heard).toEqual(["Couldn't undo: Added Free-range eggs. offline", "Undo all didn't run: busy"]);
  offOther();
});

it("a partial Undo all says only the revert-all line", async () => {
  let fail = "";

  const l = grocerLedger({
    revert: (r) => {
      if (r.id === fail) throw new Error("gone");
    },
  });

  off();
  ledger = l;
  off = connect(l);
  const host = mount(`<ashi-announcer min-gap-ms="40"></ashi-announcer><ashi-review></ashi-review>`);
  l.startBatch("Reorder", agent);
  const eggs = await l.record(add("eggs", "Free-range eggs"));
  await l.record(add("bread", "Sourdough loaf"));
  l.endBatch();
  await tick(60);
  heard = [];
  fail = eggs.id;
  host.querySelector("ashi-review")!.shadowRoot!.querySelector<HTMLElement>('[data-act="undo-all"]')!.click();
  await tick(150);
  expect(heard).toEqual(["Undid 1 change. Couldn't undo Added Free-range eggs."]);
});

it("takes a batch string with {agent}, and a human function that returns undefined keeps the built-in line", async () => {
  use({ text: { batch: "{agent} finished.", human: (kind) => (kind === "keep" ? undefined : "") } });
  announcer();
  const { eggs, milk } = await run();
  ledger.endBatch();
  ledger.keep(milk.id);
  await ledger.revert(eggs.id);
  await tick(200);
  expect(heard).toEqual(["Shopping agent finished.", "Kept: Added Almond milk."]);
});
