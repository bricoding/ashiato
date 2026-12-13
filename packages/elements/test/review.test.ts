import { afterEach, beforeEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Ledger } from "@ashiato/core";
import type { RecordInput } from "@ashiato/core";
import { connect } from "../src/index.js";
import type { ConnectOptions } from "../src/index.js";
import type { AshiReviewAttributes } from "../src/jsx.js";
import { add, agent, confirmAsPerson, grocerLedger, mount, order, tick } from "./helpers.js";

let ledger: Ledger;
let off: () => void;

const use = (opts: ConnectOptions = {}, l = grocerLedger()) => {
  off?.();
  ledger = l;
  off = connect(ledger, opts);

  return ledger;
};

beforeEach(() => {
  use();
});

afterEach(() => {
  off();
  document.body.replaceChildren();
});

const review = (attrs = "") => mount(`<ashi-review ${attrs}></ashi-review>`).firstElementChild as HTMLElement;
const root = (el: HTMLElement) => el.shadowRoot!;

const visible = (e: Element | null): e is HTMLElement =>
  !!e && (e as HTMLElement).checkVisibility?.() !== false && !e.closest("[hidden]");

const buttons = (el: HTMLElement) => [...root(el).querySelectorAll<HTMLElement>("button, a[href]")].filter(visible);
const names = (el: HTMLElement) => buttons(el).map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim());

const button = (el: HTMLElement, name: string) =>
  buttons(el).find((b) => (b.getAttribute("aria-label") ?? b.textContent!.trim()) === name) ?? null;

const row = (el: HTMLElement, id: string) => root(el).querySelector<HTMLElement>(`li[data-id="${id}"]`);
const focused = (el: HTMLElement) => root(el).activeElement;

const trailIds = (el: HTMLElement) =>
  [...root(el).querySelectorAll<HTMLElement>(".trail > li[data-id]")].map((li) => li.dataset.id);

const STATES = ["has-flagged", "running"] as const;

function states(el: Element): string[] {
  return STATES.filter((s) => {
    const viaState = el.matches(`:state(${s})`);
    expect(el.hasAttribute(`data-state-${s}`), `data-state-${s} mirrors :state(${s})`).toBe(viaState);

    return viaState;
  });
}

const milkSwap: RecordInput = {
  action: "cart.add",
  target: { id: "line-almond-milk", label: "Almond milk" },
  before: { sku: "oat-milk", qty: 0 },
  after: { sku: "almond-milk", qty: 2 },
  summary: "Swapped oat milk for almond milk",
  beforeText: "2 × Oat milk",
  afterText: "2 × Almond milk",
  flag: { reason: "Oat milk was out of stock" },
};

const eggsQty: RecordInput = {
  action: "cart.setQty",
  target: { id: "line-eggs", label: "Free-range eggs" },
  before: { qty: 1 },
  after: { qty: 2 },
  summary: "Eggs: 1 → 2 dozen",
  beforeText: "1 dozen",
  afterText: "2 dozen",
};

async function run(opts: { end?: boolean } = {}) {
  ledger.startBatch("Reorder my usual groceries", agent);
  await ledger.record({
    action: "history.read",
    target: { id: "history", label: "Past orders" },
    after: null,
    summary: "Read past orders",
  });
  const eggs = await ledger.record(add("eggs", "Free-range eggs"));
  const milk = await ledger.record(milkSwap);
  const qty = await ledger.record(eggsQty);
  const bread = await ledger.record(add("bread", "Sourdough loaf"));
  const o = await ledger.record(order);

  if (opts.end !== false) ledger.endBatch();

  return { eggs, milk, qty, bread, o };
}

it("is shadow DOM, with a real heading for the empty state", () => {
  const el = review();
  expect(el.shadowRoot).not.toBeNull();
  const h = root(el).querySelector("h2");
  expect(visible(h) && h.textContent).toBe("Nothing changed yet");
});

it("shows every non-read record in the order the agent made them, with what needs the person pinned above", async () => {
  const el = review();
  const { eggs, milk, qty, bread, o } = await run();
  expect(trailIds(el)).toEqual([eggs.id, milk.id, qty.id, bread.id, o.id]);
  const pin = root(el).querySelector<HTMLElement>(".pin")!;
  expect(visible(pin)).toBe(true);
  expect(pin.querySelector("h3")!.textContent).toBe("Needs you");
  // Irreversible records waiting on the person come first, then flagged ones.
  expect([...pin.querySelectorAll("button")].map((b) => b.textContent)).toEqual([o.summary, milk.summary]);
  expect(root(el).textContent).not.toContain("Read past orders");
  // The one read before the first change is a step of its own, counted in words.
  expect(root(el).querySelector(".trail > li.step .words")!.textContent).toBe("Looked around 1 time");
});

it("groups the reads between two changes into one step, with dots no screen reader hears", async () => {
  const el = review();

  const read = (n: number) => ({
    action: "history.read",
    target: { id: `h${n}`, label: "Past orders" },
    after: null,
    summary: `Read ${n}`,
  });

  ledger.startBatch("Reorder", agent);
  await ledger.record(read(1));
  await ledger.record(read(2));
  await ledger.record(add("eggs", "Free-range eggs"));
  await ledger.record(read(3));
  await ledger.record(read(4));
  await ledger.record(read(5));
  ledger.endBatch();

  const steps = [...root(el).querySelectorAll<HTMLElement>(".trail > li")].map((li) =>
    li.classList.contains("step") ? li.querySelector(".words")!.textContent : li.dataset.id ? "change" : "?",
  );

  expect(steps).toEqual(["Looked around 2 times", "change", "Looked around 3 times"]);
  const dots = root(el).querySelector<HTMLElement>(".trail > li.step .dots")!;
  expect(dots.getAttribute("aria-hidden")).toBe("true");
  expect(dots.childElementCount).toBe(2);
  expect(root(el).querySelector(".trail > li.step")!.part.contains("reads")).toBe(true);
});

it("words the pinned entries with the site's text.pinned", async () => {
  use({ text: { pinned: (r) => `Check ${r.target.label}` } });
  const el = review();
  await run();
  const pin = root(el).querySelector<HTMLElement>(".pin")!;
  expect([...pin.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Check Order", "Check Almond milk"]);
  expect(root(el).querySelector(".trail > li.step .words")!.textContent).toBe("Looked around 1 time");
});

it("a pinned entry is a button named by its visible text, with no Keep, Undo or confirm of its own", async () => {
  const el = review();
  const { milk } = await run();
  const entry = root(el).querySelector<HTMLButtonElement>(`.pin button[data-id="${milk.id}"]`)!;
  expect(entry.hasAttribute("aria-label")).toBe(false);
  expect(entry.textContent).toBe(milk.summary);
  expect(names(el).filter((n) => n.startsWith("Keep:") && n.endsWith(milk.summary))).toHaveLength(1);
  expect(root(el).querySelectorAll(".pin [data-act]:not([data-act=pin])")).toHaveLength(0);
});

it("activating a pinned entry focuses that step's row, scrolls inside the panel only, and acts on nothing", async () => {
  const el = review();
  const { milk } = await run();
  const before = ledger.export();
  root(el).querySelector<HTMLButtonElement>(`.pin button[data-id="${milk.id}"]`)!.click();
  expect(focused(el)).toBe(row(el, milk.id));
  expect(ledger.export()).toEqual(before);
  // Its own controls are on that row.
  expect(row(el, milk.id)!.querySelector("[data-act=keep]")).not.toBeNull();
});

it("the pinned heading covers a flagged change and a held order alike, so it carries no count the sub-line would count differently", async () => {
  const el = review();
  await run();
  const heading = root(el).querySelector(".pin h3")!.textContent!;
  expect(heading).toBe("Needs you");
  expect(heading).not.toMatch(/\d/);
  expect(root(el).querySelector(".sub")!.textContent).toContain("1 to check, 1 waiting for you");
  expect(root(el).querySelectorAll(".pin .pin-entry")).toHaveLength(2);
});

it("a Keep or Undo takes its entry out of the pin, and the pin goes with its heading when it is empty", async () => {
  const el = review();
  const { milk, o } = await run();
  button(el, `Keep: ${milk.summary}`)!.click();
  await tick(10);
  expect(root(el).querySelector(".pin h3")!.textContent).toBe("Needs you");
  expect(root(el).querySelector(`.pin button[data-id="${milk.id}"]`)).toBeNull();
  ledger.decline(o.id);
  await tick(10);
  expect(visible(root(el).querySelector(".pin"))).toBe(false);
});

it("says the run is still going in words, with no live region, and not once it ends", async () => {
  const el = review();
  await run({ end: false });
  const working = root(el).querySelector<HTMLElement>(".trail > li.working")!;
  expect(working.querySelector(".words")!.textContent).toBe("Still working");
  expect(working.nextElementSibling).toBeNull();
  expect(root(el).querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
  ledger.endBatch();
  expect(root(el).querySelector(".trail > li.working")).toBeNull();
});

it("shows a flagged row's reason as written, with no prefix", async () => {
  const el = review();
  const { milk } = await run();
  const reason = root(el).querySelector(`li[data-id="${milk.id}"] .reason`);
  expect(visible(reason) && reason.textContent).toBe("Oat milk was out of stock");
});

it("sets has-flagged and running, with data-state mirrors", async () => {
  const el = review();
  expect(states(el)).toEqual([]);
  const { milk } = await run({ end: false });
  expect(states(el)).toEqual(["has-flagged", "running"]);
  ledger.endBatch();
  expect(states(el)).toEqual(["has-flagged"]);
  ledger.keep(milk.id);
  expect(states(el)).toEqual([]);
});

it("uses exactly the contract parts, plus one per action on a plain change", async () => {
  const el = review();
  await run();
  const parts = new Set<string>();

  for (const e of root(el).querySelectorAll("[part]")) for (const p of e.part) parts.add(p);
  expect([...parts].filter((p) => !p.startsWith("change-")).sort()).toEqual([
    "action",
    "after",
    "before",
    "group",
    "header",
    "item",
    "item-flagged",
    "item-gate",
    "panel",
    "pin",
    "pin-gate",
    "pin-glyph",
    "reads",
  ]);
  const flaggedItems = [...root(el).querySelectorAll('[part~="item-flagged"]')];
  expect(flaggedItems).toHaveLength(1);
  expect(flaggedItems[0]!.part.contains("item")).toBe(true);
});

it("lets a site swap the glyphs: plain changes by action, the gate in the trail and the pinned list", async () => {
  const el = review();
  const { milk } = await run();
  const items = () => [...root(el).querySelectorAll<HTMLElement>('[part~="item"]')];
  const changeParts = (e: Element) => [...e.part].filter((p) => p.startsWith("change-"));

  for (const li of items()) {
    const r = ledger.get(li.dataset.id!)!;
    const plain = r.status === "applied" && r.risk === "reversible" && !r.flag;
    // Only the plain "changed" dot is the site's to swap: flagged, gate, kept and undone keep their shapes.
    expect(changeParts(li), r.summary).toEqual(plain ? [`change-${r.action.replace(".", "-")}`] : []);
    expect(li.part.contains("item-gate"), r.summary).toBe(r.risk === "irreversible");
  }

  const glyphs = [...root(el).querySelectorAll('[part~="pin-glyph"]')];
  expect(glyphs).toHaveLength(2);
  expect(glyphs.filter((g) => g.part.contains("pin-gate"))).toHaveLength(1);

  ledger.keep(milk.id);
  expect(changeParts(row(el, milk.id)!)).toEqual([]);
  const plain = items().find((li) => changeParts(li).length)!;
  await ledger.revert(plain.dataset.id!);
  expect(changeParts(plain)).toEqual([]);
});

it("names every action with its item", async () => {
  const el = review();
  await run();
  expect(names(el)).toEqual(
    expect.arrayContaining([
      "Keep: Swapped oat milk for almond milk",
      "Undo: Swapped oat milk for almond milk",
      "Undo: Added Free-range eggs",
      "Undo: Eggs: 1 → 2 dozen",
      "Undo: Added Sourdough loaf",
      "Review and confirm: Place the order",
      "Undo all 4 changes",
    ]),
  );
  expect(names(el).filter((n) => n === "Undo" || n === "Keep")).toEqual([]);
});

it("uses real headings: the title is an h2, the pinned list's an h3", async () => {
  const el = review();
  await run();
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent made 4 changes");
  expect([...root(el).querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Needs you"]);
  expect(root(el).querySelector("[role=heading]")).toBeNull();
});

it("a run that changed nothing says so, and an earlier run's waiting order says where it came from", async () => {
  const el = review();
  ledger.startBatch("Shop", agent);
  const first = await ledger.record({ ...order, afterText: "7 items. Total $43.05 · Saturday 9–11" });
  ledger.endBatch();
  ledger.startBatch("Shop again", agent);
  const second = await ledger.record({ ...order, afterText: "3 items. Total $12.00 · Saturday 9–11" });
  ledger.endBatch();
  await tick();
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent prepared 2 actions for you");
  expect(row(el, first.id)!.textContent).toContain("7 items. Total $43.05 · Saturday 9–11");
  expect(row(el, first.id)!.textContent).toContain("From an earlier visit");
  expect(row(el, second.id)!.textContent).toContain("3 items. Total $12.00");
  expect(row(el, second.id)!.textContent).not.toContain("From an earlier visit");
});

it("an irreversible row says 'needs you' only while it is waiting", async () => {
  const el = review();
  ledger.startBatch("Shop", agent);
  const o = await ledger.record(order);
  await tick();
  const badge = () => row(el, o.id)!.querySelector(".badge")!.textContent;
  expect(badge()).toBe("Needs you. Can't be undone.");
  ledger.decline(o.id);
  await tick();
  expect(badge()).toBe("Can't be undone.");
});

it("a declined item reads the site's declinedNote, given the records in view; default 'You declined this.'", async () => {
  const el = review();
  ledger.startBatch("Shop", agent);
  const bread = await ledger.record(add("sourdough", "Sourdough loaf"));
  const o = await ledger.record(order);
  ledger.decline(o.id);
  await tick();
  expect(row(el, o.id)!.textContent).toContain("You declined this.");
  use(
    {
      text: {
        declinedNote: (r, records) =>
          records.some((x) => x.batch === r.batch && x.status === "reverted")
            ? "Cancelled: the cart changed."
            : "Nope.",
      },
    },
    ledger,
  );
  await ledger.revert(bread.id);
  await tick();
  expect(row(el, o.id)!.textContent).toContain("Cancelled: the cart changed.");
});

it("never speaks: no live region, status or alert role in its shadow root", async () => {
  const el = review();
  await run();
  ledger.keep(ledger.current().find((r) => r.flag)!.id);
  expect(root(el).querySelector("[aria-live], [role=status], [role=alert], [role=log]")).toBeNull();
});

it("updates items in place: one row per record id", async () => {
  const el = review();
  const { eggs, milk } = await run();
  const before = row(el, eggs.id);
  ledger.keep(milk.id);
  await ledger.revert(eggs.id);
  expect(row(el, eggs.id)).toBe(before);
  expect(root(el).querySelectorAll(`li[data-id="${eggs.id}"]`)).toHaveLength(1);
});

it("a focused button keeps focus when an agent change arrives", async () => {
  const el = review();
  ledger.startBatch("Reorder", agent);
  const eggs = await ledger.record(add("eggs", "Free-range eggs"));
  const undo = button(el, `Undo: ${eggs.summary}`)!;
  undo.focus();
  await ledger.record(add("bread", "Sourdough loaf"));
  await ledger.record(milkSwap);
  expect(focused(el)).toBe(undo);
  ledger.endBatch();
  expect(focused(el)).toBe(undo);
});

it("a focused button keeps focus when another item's cascade runs, or the person keeps another item", async () => {
  const el = review();
  const { eggs, milk, bread } = await run();
  const undo = button(el, `Undo: ${bread.summary}`)!;
  undo.focus();
  await ledger.revert(eggs.id); // cascades to the eggs quantity change
  expect(focused(el)).toBe(undo);
  ledger.keep(milk.id);
  expect(focused(el)).toBe(undo);
});

it("after the person's own undo, focus moves to that item's row, never to body", async () => {
  const el = review();
  const { milk, bread } = await run();
  const undo = button(el, `Undo: ${bread.summary}`)!;
  undo.focus();
  undo.click();
  await tick(10);
  expect(ledger.current().find((r) => r.id === bread.id)!.status).toBe("reverted");
  expect(focused(el)).toBe(row(el, bread.id));
  expect(row(el, bread.id)!.tabIndex).toBe(-1);
  expect(document.activeElement).toBe(el);
  // A flagged item moves to the rest when undone; the rest opens so its row can hold focus.
  await tick();
  button(el, `Undo: ${milk.summary}`)!.focus();
  button(el, `Undo: ${milk.summary}`)!.click();
  await tick(10);
  expect(focused(el)).toBe(row(el, milk.id));
});

it("the row that takes focus after the person's undo starts with the announcer's line, once", async () => {
  const el = review();
  const { bread } = await run();
  const undo = button(el, `Undo: ${bread.summary}`)!;
  undo.focus();
  undo.click();
  await tick(10);
  const r = row(el, bread.id)!;
  expect(focused(el)).toBe(r);
  const lead = r.firstElementChild as HTMLElement;
  expect(lead.className).toBe("lead");
  expect(lead.textContent).toBe(`Undone: ${bread.summary}.`);
  // Read once: leaving the row clears it, so a later read of the row doesn't repeat it.
  root(el).querySelector("h2")!.focus();
  expect(lead.textContent).toBe("");
});

it("Undo all reverts every applied record in one call; focus goes to the title, the order stays pending", async () => {
  const el = review();
  const { o } = await run();
  const human: string[] = [];
  ledger.addEventListener("human", (e) => human.push((e as CustomEvent<{ kind: string }>).detail.kind));
  const all = button(el, "Undo all 4 changes")!;
  all.focus();
  all.click();
  await tick(10);
  expect(human).toEqual(["revert-all"]);
  expect(ledger.current().filter((r) => r.status === "applied")).toEqual([]);
  expect(ledger.current().find((r) => r.id === o.id)!.status).toBe("pending");
  expect(button(el, "Undo all 4 changes")).toBeNull();
  expect(focused(el)).toBe(root(el).querySelector("h2"));
});

it("a final batch shows no Undo and no Undo all, and a Final note on each applied item", async () => {
  const el = review();
  const { eggs, o } = await run();
  await confirmAsPerson(ledger, o);
  expect(names(el).filter((n) => n.startsWith("Undo"))).toEqual([]);
  expect(row(el, eggs.id)!.textContent).toContain("Can't be undone now");
  const applied = ledger.current().filter((r) => r.status === "applied");

  for (const r of applied) expect(row(el, r.id)!.textContent, r.summary).toContain("Can't be undone now");
  expect(root(el).textContent).toContain("These changes are final.");
});

it("site mode: the go-to button dispatches a bubbling, composed, cancelable ashi-review-goto", async () => {
  const el = review();
  const { o } = await run();
  const seen: CustomEvent[] = [];
  document.addEventListener("ashi-review-goto", (e) => seen.push(e as CustomEvent), { once: true });
  button(el, `Review and confirm: ${o.summary}`)!.click();
  expect(seen).toHaveLength(1);
  expect(seen[0]!.detail).toEqual({ id: o.id });
  expect([seen[0]!.bubbles, seen[0]!.composed, seen[0]!.cancelable]).toEqual([true, true, true]);
});

it("harness mode: no confirm, decline or go-to-confirm control; pending items link to confirm-href", async () => {
  use({ text: { harnessLink: "Confirm on Fresh Market" } });
  const el = review('surface="harness" confirm-href="https://shop.example/cart#gate"');
  const { o } = await run();
  // The pinned entry only jumps to its row, so it isn't a confirm control even when its text says "Place".
  expect(
    buttons(el)
      .filter((b) => !b.closest(".pin"))
      .map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim())
      .filter((n) => /confirm|place|decline|go to/i.test(n) && !n.startsWith("Confirm on Fresh Market")),
  ).toEqual([]);
  expect(
    buttons(el)
      .filter((b) => b.tagName === "BUTTON" && !b.closest(".pin"))
      .map((b) => b.getAttribute("aria-label") ?? b.textContent)
      .filter((n) => /confirm|place|decline/i.test(n!)),
  ).toEqual([]);
  expect(root(el).querySelector('[data-act="goto"]')).toBeNull();
  const link = row(el, o.id)!.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("https://shop.example/cart#gate");
  expect(link.textContent).toBe("Confirm on Fresh Market");
  expect(names(el)).toContain("Undo all 4 changes");
});

it("harness mode: a {id} in confirm-href is filled per row with that row's own record id, and only a plain id gets a link (D50)", async () => {
  use({ text: { harnessLink: "Confirm on Fresh Market" } });
  const el = review('surface="harness" confirm-href="https://shop.example/confirm/{id}"');
  const { o } = await run({ end: false });
  const second = await ledger.record({ ...order, summary: "Place another order" });
  ledger.endBatch();
  expect(row(el, o.id)!.querySelector("a")!.getAttribute("href")).toBe(`https://shop.example/confirm/${o.id}`);
  expect(row(el, second.id)!.querySelector("a")!.getAttribute("href")).toBe(
    `https://shop.example/confirm/${second.id}`,
  );
  // An id that isn't plain gets no link at all, never a link with the slot left in.
  const odd = new Ledger({ newId: () => "../x?y=1" });
  odd.register("order.place", { risk: "irreversible", apply: () => {} });
  use({ text: { harnessLink: "Confirm on Fresh Market" } }, odd);
  odd.startBatch("Order", agent);
  await odd.record({ ...order, action: "order.place" });
  expect([...root(el).querySelectorAll("a")].filter(visible)).toEqual([]);
});

it("harness mode without confirm-href shows text only", async () => {
  const el = review('surface="harness"');
  const { o } = await run();
  expect([...row(el, o.id)!.querySelectorAll("a, button")].filter(visible)).toEqual([]);
  expect(row(el, o.id)!.textContent).toContain("Only you can do this");
});

it("all its text is site-written through connect options, with generic defaults", async () => {
  use({
    text: {
      title: "{agent} changed things in your cart",
      working: "{agent} is busy in your cart",
      reversibleNote: "Everything here can be undone until checkout.",
      finalNote: "Order placed. These changes are final.",
      gotoLabel: "Review order",
      gateNote: "Only you can place it.",
    },
  });
  const el = review();
  const { o } = await run();
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent changed things in your cart");
  expect(root(el).textContent).toContain("Everything here can be undone until checkout.");
  expect(button(el, "Review order: Place the order")).not.toBeNull();
  expect(row(el, o.id)!.textContent).toContain("Only you can place it.");
  await confirmAsPerson(ledger, o);
  expect(root(el).textContent).toContain("Order placed. These changes are final.");
  expect(root(el).textContent).toContain("Can't be undone now");
});

it("uses only the ReviewSource surface of the ledger", async () => {
  const allowed = new Set([
    "batch",
    "current",
    "summary",
    "revert",
    "revertAll",
    "keep",
    "addEventListener",
    "removeEventListener",
    "dispatchEvent",
  ]);

  const real = grocerLedger();
  const used = new Set<string>();

  const spy = new Proxy(real, {
    get(t, k) {
      if (typeof k === "string") used.add(k);
      const v = Reflect.get(t, k, t);

      return typeof v === "function" ? v.bind(t) : v;
    },
  });

  use({}, real);
  off();
  off = connect(spy as Ledger);
  const el = review();
  used.clear();
  real.startBatch("Reorder", agent);
  await real.record(add("eggs", "Free-range eggs"));
  await real.record(milkSwap);
  real.endBatch();
  button(el, "Keep: Swapped oat milk for almond milk")!.click();
  button(el, "Undo all 2 changes")!.click();
  await tick(10);
  expect([...used].filter((k) => !allowed.has(k))).toEqual([]);
  expect(used.has("revertAll")).toBe(true);
});

it("every action is reachable with Tab: the pinned entries first, then the trail in order", async () => {
  const el = review("collapsible");
  await run();
  const reached: string[] = [];
  document.body.focus();

  for (let i = 0; i < 14; i++) {
    await userEvent.tab();
    const a = focused(el) as HTMLElement | null;

    if (a) reached.push(a.getAttribute("aria-label") ?? a.textContent!.trim());
  }

  // The fold button, then the pin ("To check"), then the trail: each row's own controls follow it.
  expect(reached.slice(0, 3)).toEqual([
    "Shopping agent's changes: 4 changes, 1 to check, 1 waiting for you",
    "Place the order",
    "Swapped oat milk for almond milk",
  ]);

  expect(reached).toEqual(
    expect.arrayContaining([
      "Keep: Swapped oat milk for almond milk",
      "Review and confirm: Place the order",
      "Undo: Added Free-range eggs",
      "Undo: Eggs: 1 → 2 dozen",
      "Undo: Added Sourdough loaf",
      "Undo all 4 changes",
    ]),
  );
});

it("turns off transitions under prefers-reduced-motion and marks provenance by form and text", async () => {
  const el = review();
  const { milk, eggs } = await run();
  const rules = root(el).adoptedStyleSheets.flatMap((s) => [...s.cssRules]);

  const reduced = rules.filter(
    (r): r is CSSMediaRule => r instanceof CSSMediaRule && r.conditionText.includes("prefers-reduced-motion: reduce"),
  );

  expect(reduced.length).toBeGreaterThan(0);
  expect(reduced.some((r) => r.cssText.includes("transition: none"))).toBe(true);
  expect(getComputedStyle(row(el, milk.id)!).borderInlineStartStyle).toBe("double");
  expect(getComputedStyle(row(el, eggs.id)!).borderInlineStartStyle).toBe("solid");
  expect(row(el, milk.id)!.textContent).toContain("Check this");
  expect(row(el, eggs.id)!.querySelector(".badge")!.hasAttribute("hidden")).toBe(true);
});

it("harness mode: each pending item's link names its item", async () => {
  use({ text: { harnessLink: "Confirm on Fresh Market" } });
  const el = review('surface="harness" confirm-href="#gate"');
  ledger.startBatch("Reorder", agent);
  const a = await ledger.record(order);
  const b = await ledger.record({ ...order, target: { id: "tip", label: "Tip" }, summary: "Add a delivery tip" });
  ledger.endBatch();
  const label = (id: string) => row(el, id)!.querySelector("a")!.getAttribute("aria-label");
  expect(label(a.id)).toBe("Confirm on Fresh Market: Place the order");
  expect(label(b.id)).toBe("Confirm on Fresh Market: Add a delivery tip");
});

it("during the person's slow undo of one item, another surface hiding a different focused control does not move focus", async () => {
  let release!: () => void;

  const slow = new Promise<void>((r) => {
    release = r;
  });

  use({}, grocerLedger({ revert: () => slow }));
  const el = review();
  const { bread, milk } = await run();
  button(el, `Undo: ${bread.summary}`)!.click(); // in flight until released
  await tick();
  const keep = button(el, `Keep: ${milk.summary}`)!;
  keep.focus();
  ledger.keep(milk.id); // not this person action: the milk row moves into the closed rest
  expect(focused(el)).not.toBe(row(el, milk.id));
  release();
  await tick(10);
  expect(ledger.get(bread.id)!.status).toBe("reverted");
  expect(focused(el)).not.toBe(row(el, milk.id));
});

it("overlapping person actions each keep their own entry: the second still hands focus to its row", async () => {
  const gates = new Map<string, () => void>();
  use({}, grocerLedger({ revert: (r) => new Promise<void>((res) => gates.set(r.id, res)) }));
  const el = review();
  const { eggs, milk } = await run();
  button(el, `Undo: ${eggs.summary}`)!.click();
  await tick();
  const undoMilk = button(el, `Undo: ${milk.summary}`)!;
  undoMilk.focus();
  undoMilk.click();
  await tick();
  expect(focused(el)).toBe(row(el, milk.id));
  // The first settles while the second still runs. When the second settles, its row moves into the
  // closed rest: the rest opens so the row keeps focus.
  gates.get(eggs.id)!();
  await tick(10);
  gates.get(milk.id)!();
  await tick(10);
  expect(ledger.get(milk.id)!.status).toBe("reverted");
  expect(focused(el)).toBe(row(el, milk.id));
});

const refusals = () => {
  const seen: CustomEvent[] = [];
  const on = (e: Event) => seen.push(e as CustomEvent);
  document.addEventListener("ashi-review-refused", on);

  return { seen, off: () => document.removeEventListener("ashi-review-refused", on) };
};

it("a failed undo shows the reason in its row and dispatches ashi-review-refused; the next success clears it", async () => {
  let fail = true;
  use(
    {},
    grocerLedger({
      revert: () => {
        if (fail) throw new Error("the shop is offline");
      },
    }),
  );
  const el = review();
  const { bread } = await run();
  const r = refusals();
  button(el, `Undo: ${bread.summary}`)!.click();
  await tick(10);
  expect(ledger.get(bread.id)!.status).toBe("applied");
  expect(row(el, bread.id)!.textContent).toContain("Couldn't undo: Undo failed: the shop is offline");
  expect(r.seen).toHaveLength(1);
  expect(r.seen[0]!.detail).toEqual({ kind: "revert", id: bread.id, reason: "Undo failed: the shop is offline" });
  expect([r.seen[0]!.bubbles, r.seen[0]!.composed]).toEqual([true, true]);
  // Not a live region: only ashi-announcer speaks.
  expect(root(el).querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
  fail = false;
  button(el, `Undo: ${bread.summary}`)!.click();
  await tick(10);
  expect(row(el, bread.id)!.textContent).not.toContain("Couldn't undo");
  expect(r.seen).toHaveLength(1);
  r.off();
});

it("a refused keep shows in its row; an Undo all that undoes nothing shows in the footer; the next batch clears both", async () => {
  const real = grocerLedger({
    revert: () => {
      throw new Error("the shop is offline");
    },
  });

  const spy = new Proxy(real, {
    get(t, k) {
      if (k === "keep") return () => ({ ok: false, reason: "Another action on this is still running." });
      const v = Reflect.get(t, k, t);

      return typeof v === "function" ? v.bind(t) : v;
    },
  });

  use({}, real);
  off();
  off = connect(spy as Ledger);
  const el = review();
  const { milk } = await run();
  const r = refusals();
  button(el, `Keep: ${milk.summary}`)!.click();
  await tick(10);
  expect(row(el, milk.id)!.textContent).toContain("Couldn't keep: Another action on this is still running.");
  button(el, "Undo all 4 changes")!.click();
  await tick(10);
  const foot = root(el).querySelector(".foot")!;
  expect(foot.textContent).toContain("Couldn't undo all: Undo failed: the shop is offline");
  expect(r.seen.map((e) => e.detail)).toEqual([
    { kind: "keep", id: milk.id, reason: "Another action on this is still running." },
    { kind: "revert-all", reason: "Undo failed: the shop is offline" },
  ]);
  real.startBatch("Again", agent);
  await real.record(add("rye", "Rye loaf"));
  real.endBatch();
  expect(root(el).textContent).not.toContain("Couldn't");
  expect(root(el).textContent).not.toContain("didn't run");
  r.off();
});

it("a partial Undo all shows where it stopped but dispatches no ashi-review-refused", async () => {
  let failId = "";
  use(
    {},
    grocerLedger({
      revert: (rec) => {
        if (rec.id === failId) throw new Error("gone");
      },
    }),
  );
  const el = review();
  const { eggs } = await run();
  failId = eggs.id;
  const r = refusals();
  button(el, "Undo all 4 changes")!.click();
  await tick(10);
  expect(ledger.get(eggs.id)!.status).toBe("applied");
  expect(root(el).querySelector(".foot")!.textContent).toContain("Undid some, then stopped: Undo failed: gone");
  expect(r.seen).toEqual([]);
  r.off();
});

it("refresh() re-renders with the current options, for site text read at render time", async () => {
  let brand = "Fresh Market";
  use({ text: { siteLink: () => `Open ${brand} to review` } });
  const el = review('surface="harness" actions="none" review-href="#cart"') as HTMLElement & { refresh(): void };
  await run();
  const link = () => root(el).querySelector<HTMLAnchorElement>('a[data-act="site"]')!;
  expect(link().textContent).toBe("Open Fresh Market to review");
  brand = "Northwind Grocer";
  el.refresh();
  expect(link().textContent).toBe("Open Northwind Grocer to review");
});

/* ---------- Read-only mode (D41): actions="none" and review-href ---------- */

it('actions="none" renders no Undo, Undo all or Keep at all, not even hidden', async () => {
  const el = review('surface="harness" actions="none" confirm-href="#gate"');
  const { milk } = await run();

  for (const sel of ['[data-act="undo"]', '[data-act="keep"]', '[data-act="undo-all"]', '[data-act="goto"]']) {
    expect(root(el).querySelector(sel), sel).toBeNull();
  }

  expect(names(el).filter((n) => /^(Undo|Keep)\b/.test(n))).toEqual([]);
  // What changed is still all there, as text.
  expect(row(el, milk.id)!.textContent).toContain("Swapped oat milk for almond milk");
  expect(row(el, milk.id)!.textContent).toContain("Check this");
});

it('actions="none" also holds in site mode, and after more agent changes', async () => {
  const el = review('actions="none"');
  ledger.startBatch("Reorder", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  await ledger.record(milkSwap);
  ledger.endBatch();
  expect(root(el).querySelector('[data-act="undo"], [data-act="keep"], [data-act="undo-all"]')).toBeNull();
});

it("review-href renders a link with the site's text, and its accessible name is that text", async () => {
  use({ text: { siteLink: (s) => `Review and undo on Fresh Market (${s.applied})` } });
  const el = review('surface="harness" actions="none" review-href="https://shop.example/cart"');
  await run();
  const link = root(el).querySelector<HTMLAnchorElement>('a[data-act="site"]')!;
  expect(visible(link)).toBe(true);
  expect(link.getAttribute("href")).toBe("https://shop.example/cart");
  expect(link.textContent).toBe("Review and undo on Fresh Market (4)");
  expect(names(el)).toContain("Review and undo on Fresh Market (4)");
});

it("review-href has a generic default text, and no link without the attribute", async () => {
  const el = review('surface="harness" actions="none"');
  await run();
  expect(visible(root(el).querySelector('a[data-act="site"]'))).toBe(false);
  el.setAttribute("review-href", "/cart");
  expect(names(el)).toContain("Review and undo on the site");
});

it("switching from read-only to actions keeps focus where it was, and adds the controls", async () => {
  const el = review('surface="harness" actions="none" confirm-href="#gate" review-href="/cart"');
  const { o, eggs } = await run();
  const link = row(el, o.id)!.querySelector("a")!;
  link.focus();
  expect(focused(el)).toBe(link);
  el.removeAttribute("actions");
  expect(focused(el)).toBe(link);
  expect(button(el, "Undo: Added Free-range eggs")).not.toBeNull();
  expect(names(el)).toContain("Undo all 4 changes");
  // And back: the site link keeps focus too, and the controls are gone again.
  const site = root(el).querySelector<HTMLElement>('a[data-act="site"]')!;
  site.focus();
  el.setAttribute("actions", "none");
  expect(focused(el)).toBe(site);
  expect(row(el, eggs.id)!.querySelector('[data-act="undo"]')).toBeNull();
});

it('switching to actions="none" moves focus from a removed Undo or Keep to its row, and from Undo all to the title', async () => {
  const el = review('surface="harness" confirm-href="#gate" review-href="/cart"');
  const { milk, eggs } = await run();
  button(el, "Undo: Added Free-range eggs")!.focus();
  el.setAttribute("actions", "none");
  expect(focused(el)).toBe(row(el, eggs.id));
  el.removeAttribute("actions");
  button(el, "Keep: Swapped oat milk for almond milk")!.focus();
  el.setAttribute("actions", "none");
  expect(focused(el)).toBe(row(el, milk.id));
  el.removeAttribute("actions");
  button(el, "Undo all 4 changes")!.focus();
  el.setAttribute("actions", "none");
  expect(focused(el)).toBe(root(el).querySelector("h2"));
  expect(document.activeElement).toBe(el);
});

it('read-only drops the "you can undo" note: the site link is the way to undo', async () => {
  const el = review('surface="harness" actions="none" review-href="/cart"');
  await run();
  const foot = root(el).querySelector<HTMLElement>(".foot")!;
  expect(visible(foot)).toBe(true);
  expect(foot.innerText).not.toContain("You can undo any of these.");
  el.removeAttribute("actions");
  expect(foot.innerText).toContain("You can undo any of these.");
});

it('actions="undo" renders Undo and Undo all but no Keep at all; going there moves focus from Keep to its row', async () => {
  const el = review('surface="harness" confirm-href="#gate"');
  const { milk } = await run();
  button(el, "Keep: Swapped oat milk for almond milk")!.focus();
  el.setAttribute("actions", "undo");
  expect(root(el).querySelector('[data-act="keep"]')).toBeNull();
  expect(focused(el)).toBe(row(el, milk.id));
  expect(button(el, "Undo: Swapped oat milk for almond milk")).not.toBeNull();
  expect(names(el)).toContain("Undo all 4 changes");
  expect(root(el).querySelector(".foot")!.textContent).toContain("You can undo any of these.");
});

it("the JSX attribute types know the read-only attributes", () => {
  // A type check: `pnpm typecheck` fails if jsx.d.ts lacks them.
  const attrs: AshiReviewAttributes = { surface: "harness", actions: "none", "review-href": "/cart" };
  const undoOnly: AshiReviewAttributes = { actions: "undo" };
  expect(undoOnly.actions).toBe("undo");
  expect(attrs.actions).toBe("none");
});

it("undoing an older change while a newer one on the same item stands: the ledger's reason shows in its row", async () => {
  const el = review();
  ledger.startBatch("Reorder my usual groceries", agent);
  const older = await ledger.record(eggsQty);
  const newer = await ledger.record({
    ...eggsQty,
    before: { qty: 2 },
    after: { qty: 5 },
    summary: "Eggs: 2 → 5 dozen",
  });
  ledger.endBatch();
  const r = refusals();
  button(el, `Undo: ${older.summary}`)!.click();
  await tick(10);
  expect(ledger.get(older.id)!.status).toBe("applied");
  const reason = "Free-range eggs was changed again later. Undo that change first.";
  expect(row(el, older.id)!.textContent).toContain(`Couldn't undo: ${reason}`);
  expect(r.seen.map((e) => e.detail)).toEqual([{ kind: "revert", id: older.id, reason }]);
  // Newest first works, and then the older one can go too.
  button(el, `Undo: ${newer.summary}`)!.click();
  await tick(10);
  button(el, `Undo: ${older.summary}`)!.click();
  await tick(10);
  expect([ledger.get(newer.id)!.status, ledger.get(older.id)!.status]).toEqual(["reverted", "reverted"]);
  expect(row(el, older.id)!.textContent).not.toContain("Couldn't undo");
  r.off();
});

/* ---------- Undo limits (D48): records past reversibleUntil are final here ---------- */

it("a record past its reversibleUntil shows as final, with no Undo, and Undo all counts only what can still be undone", async () => {
  const el = review();
  ledger.startBatch("Reorder my usual groceries", agent);
  const old = await ledger.record({ ...eggsQty, reversibleUntil: Date.now() - 1 });
  await ledger.record(add("bread", "Sourdough loaf", { reversibleUntil: Date.now() + 60_000 }));
  ledger.endBatch();
  expect(row(el, old.id)!.textContent).toContain("Can't be undone now");
  expect(button(el, "Undo: Eggs: 1 → 2 dozen")).toBeNull();
  expect(button(el, "Undo: Added Sourdough loaf")).not.toBeNull();
  expect(names(el)).not.toContain("Undo all 1 change");
});

it("when nothing in the batch can still be undone: no Undo all, and the foot says the changes are final", async () => {
  const el = review();
  ledger.startBatch("Reorder my usual groceries", agent);
  await ledger.record({ ...eggsQty, reversibleUntil: Date.now() - 1 });
  ledger.endBatch();
  expect(names(el).filter((n) => n.startsWith("Undo"))).toEqual([]);
  // No "you can undo" note: the foot (note and Undo all) isn't shown at all.
  expect(visible(root(el).querySelector(".foot"))).toBe(false);
});

it("Undo all counts only what revertAll reverts before it stops: newest first, up to the first record past its time", async () => {
  const el = review();
  ledger.startBatch("Reorder my usual groceries", agent);
  await ledger.record(add("eggs", "Free-range eggs", { reversibleUntil: Date.now() + 60_000 }));
  await ledger.record(add("bread", "Sourdough loaf", { reversibleUntil: Date.now() + 60_000 }));
  ledger.endBatch();
  expect(names(el)).toContain("Undo all 2 changes");
  // A newer change past its time: revertAll would stop at it at once, so no Undo all.
  ledger.startBatch("Reorder my usual groceries", agent);
  const a = await ledger.record(add("milk", "Oat milk", { reversibleUntil: Date.now() + 60_000 }));
  await ledger.record({
    ...eggsQty,
    target: { id: a.target.id, label: "Oat milk" },
    summary: "Oat milk: 1 → 2",
    reversibleUntil: Date.now() - 1,
  });
  ledger.endBatch();
  expect(button(el, "Undo: Added Oat milk")).not.toBeNull();
  expect(names(el).filter((n) => n.startsWith("Undo all"))).toEqual([]);
});

it("re-renders when a record's undo time runs out", async () => {
  const el = review();
  ledger.startBatch("Reorder my usual groceries", agent);
  const r = await ledger.record({ ...eggsQty, reversibleUntil: Date.now() + 150 });
  ledger.endBatch();
  expect(button(el, "Undo: Eggs: 1 → 2 dozen")).not.toBeNull();
  await tick(300);
  expect(button(el, "Undo: Eggs: 1 → 2 dozen")).toBeNull();
  expect(row(el, r.id)!.textContent).toContain("Can't be undone now");
});

it("binds to a Ledger rehydrated with import(): a later visit shows the stored run and can undo it", async () => {
  ledger.startBatch("Reorder my usual groceries", agent);
  const r = await ledger.record(eggsQty);
  ledger.endBatch();
  const stored = ledger.export({ batch: r.batch, redact: (x) => x });
  const later = grocerLedger();
  later.import(stored);
  use({}, later);
  const el = review();
  expect(root(el).textContent).toContain("Reorder my usual groceries");
  button(el, "Undo: Eggs: 1 → 2 dozen")!.click();
  await tick();
  expect(later.get(r.id)!.status).toBe("reverted");
});

it("observes the read-only attributes", () => {
  expect((customElements.get("ashi-review") as unknown as { observedAttributes: string[] }).observedAttributes).toEqual(
    expect.arrayContaining(["actions", "review-href"]),
  );
});

it("rows that share a summary are numbered in the order the agent made them, in their text and every control's name", async () => {
  use({ text: { harnessLink: "Confirm on Fresh Market" } });
  const el = review('surface="harness" confirm-href="https://shop.example/confirm/{id}"');
  const { o } = await run({ end: false });
  const lone = names(el).filter((n) => n.startsWith("Confirm on Fresh Market"));
  expect(lone).toEqual(["Confirm on Fresh Market: Place the order"]);
  const second = await ledger.record({ ...order });
  ledger.endBatch();
  expect(row(el, o.id)!.textContent).toContain("Place the order (1)");
  expect(row(el, second.id)!.textContent).toContain("Place the order (2)");
  expect(names(el).filter((n) => n.startsWith("Confirm on Fresh Market"))).toEqual([
    "Confirm on Fresh Market: Place the order (1)",
    "Confirm on Fresh Market: Place the order (2)",
  ]);
  // A summary used once gets no number.
  expect(
    names(el)
      .filter((n) => n.startsWith("Undo: "))
      .every((n) => !/\(\d+\)$/.test(n)),
  ).toBe(true);
});

it("a confirmed or expired order says what happened without claiming who approved it", async () => {
  const el = review();
  const { o } = await run();
  await confirmAsPerson(ledger, o);
  await tick(10);
  expect(row(el, o.id)!.textContent).toContain("Confirmed.");
  expect(root(el).textContent).not.toMatch(/You confirmed/);
});

/* ---------- Panel polish (2026-12 UI review) ---------- */

it("says the counts once, in one plain line under the title, and never as chips", async () => {
  const el = review();
  const { eggs } = await run();
  button(el, `Undo: ${eggs.summary}`)!.click();
  await tick(10);
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent made 4 changes");
  expect(root(el).querySelector(".sub")!.textContent).toBe("2 changes, 1 to check, 1 waiting for you. You undid 2.");
  expect(root(el).querySelector(".chips")).toBeNull();
});

it("says so when the person undid everything", async () => {
  const el = review();
  ledger.startBatch("Reorder", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  await ledger.record(add("bread", "Sourdough loaf"));
  ledger.endBatch();
  button(el, "Undo all 2 changes")!.click();
  await tick(10);
  expect(root(el).querySelector("h2")!.textContent).toBe("You undid all 2 changes");
  expect(visible(root(el).querySelector(".sub"))).toBe(false);
});

it("says 'the change', not 'all 1 change', when the person undid the only one", async () => {
  const el = review();
  ledger.startBatch("Reorder", agent);
  const eggs = await ledger.record(add("eggs", "Free-range eggs"));
  ledger.endBatch();
  button(el, `Undo: ${eggs.summary}`)!.click();
  await tick(10);
  expect(root(el).querySelector("h2")!.textContent).toBe("You undid the change");
});

it("hides Undo all when there is only one change, because Undo is the same control", async () => {
  const el = review();
  ledger.startBatch("Reorder", agent);
  const eggs = await ledger.record(add("eggs", "Free-range eggs"));
  ledger.endBatch();
  expect(button(el, `Undo: ${eggs.summary}`)).not.toBeNull();
  expect(names(el).some((n) => n.startsWith("Undo all"))).toBe(false);
});

it("draws no strikethrough: not on the before text, not on an undone row", async () => {
  const el = review();
  const { milk, eggs } = await run();
  button(el, `Undo: ${eggs.summary}`)!.click();
  await tick(10);
  const lines = [row(el, milk.id)!.querySelector(".before")!, row(el, eggs.id)!.querySelector(".what")!];

  for (const e of lines) expect(getComputedStyle(e).textDecorationLine, e.className).toBe("none");
});

it("rule: no monospace and no uppercase anywhere in the panel", async () => {
  const el = review();
  await run();

  const css = root(el)
    .adoptedStyleSheets.flatMap((s) => [...s.cssRules])
    .map((r) => r.cssText)
    .join("\n");

  expect(css).not.toMatch(/ui-monospace|font-mono|text-transform:\s*uppercase/);

  for (const e of root(el).querySelectorAll<HTMLElement>("button, .title, .what")) {
    expect(getComputedStyle(e).textTransform, e.className).toBe("none");
  }
});

/* ---------- Fold ---------- */

const fold = (el: HTMLElement) => root(el).querySelector<HTMLButtonElement>("button.fold")!;

it("folded, the whole bar is one button with a fixed name that holds the counts, and aria-expanded", async () => {
  const el = review("collapsible folded");
  await run();
  const b = fold(el);
  const name = "Shopping agent's changes: 4 changes, 1 to check, 1 waiting for you";
  expect(visible(b)).toBe(true);
  expect(b.getAttribute("aria-expanded")).toBe("false");
  expect(b.getAttribute("aria-label")).toBe(name);
  // The label people see is the label they can speak (WCAG 2.5.3).
  expect(b.textContent).toBe(name);
  // The bar has no other control: everything else is out of the tree.
  expect(names(el)).toEqual([name]);
  expect(visible(root(el).querySelector("h2"))).toBe(false);
  expect(visible(root(el).querySelector(".foot"))).toBe(false);
});

it("the same button opens and folds the panel, keeps focus, keeps its name, and says so with an event", async () => {
  const el = review("collapsible folded");
  await run();
  const b = fold(el);
  const name = b.getAttribute("aria-label");
  const events: boolean[] = [];
  el.addEventListener("ashi-review-fold", (e) => {
    // SAFETY: ashi-review-fold is dispatched only as a CustomEvent with { folded }.
    events.push((e as CustomEvent<{ folded: boolean }>).detail.folded);
  });
  b.focus();
  b.click();
  expect(el.hasAttribute("folded")).toBe(false);
  expect(fold(el)).toBe(b);
  expect(focused(el)).toBe(b);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  expect(b.getAttribute("aria-label")).toBe(name);
  expect(visible(root(el).querySelector("h2"))).toBe(true);
  b.click();
  expect(el.hasAttribute("folded")).toBe(true);
  expect(focused(el)).toBe(b);
  expect(b.getAttribute("aria-expanded")).toBe("false");
  expect(events).toEqual([false, true]);
});

it("an agent's change never opens or folds the panel", async () => {
  const el = review("collapsible folded");
  ledger.startBatch("Reorder", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(el.hasAttribute("folded")).toBe(true);
  expect(fold(el).getAttribute("aria-label")).toBe("Shopping agent's changes: 1 change");
  await ledger.record(milkSwap);
  ledger.endBatch();
  expect(el.hasAttribute("folded")).toBe(true);
  expect(fold(el).getAttribute("aria-label")).toBe("Shopping agent's changes: 2 changes, 1 to check");
  expect(fold(el).getAttribute("aria-expanded")).toBe("false");
});

it("without collapsible there is no fold control, and folded does nothing", async () => {
  const el = review("folded");
  await run();
  expect(visible(fold(el))).toBe(false);
  expect(visible(root(el).querySelector("h2"))).toBe(true);
});

/* ---------- Focus, right-to-left and reflow ---------- */

const FOCUS = "rgb(238, 233, 222)";

it("every control shows the --ashi-focus ring when reached by keyboard, not the agent ink", async () => {
  const el = review("collapsible");
  const { milk } = await run();
  const seen = new Set<string>();
  document.body.focus();

  for (let i = 0; i < 14; i++) {
    await userEvent.tab();
    const a = focused(el);

    if (!(a instanceof HTMLElement)) continue;
    const s = getComputedStyle(a);
    seen.add(a.className || a.tagName);
    expect(s.outlineStyle, a.outerHTML).toBe("solid");
    expect(parseFloat(s.outlineWidth)).toBeGreaterThan(0);
    expect(s.outlineColor).toBe(FOCUS);
  }

  // The fold button, a pinned entry, and action buttons were all reached.
  expect([...seen]).toEqual(expect.arrayContaining(["fold", "pin-entry"]));
  // A row reached from a pinned entry is outlined too.
  root(el).querySelector<HTMLButtonElement>(`.pin button[data-id="${milk.id}"]`)!.click();
  expect(getComputedStyle(row(el, milk.id)!).outlineColor).toBe(FOCUS);
});

it("mirrors in right-to-left text: stripes, the fold button and the arrow swap sides, and site text is isolated", async () => {
  const el = review("collapsible");
  const { eggs, milk } = await run();
  el.parentElement!.setAttribute("dir", "rtl");
  const stripe = getComputedStyle(row(el, eggs.id)!);
  expect(stripe.borderRightStyle).toBe("solid");
  expect(stripe.borderLeftStyle).toBe("none");
  const panel = root(el).querySelector(".panel")!.getBoundingClientRect();
  const fold = fold_(el).getBoundingClientRect();
  // Open, the fold button sits at the inline end: the left edge in right-to-left text.
  expect(fold.left - panel.left).toBeLessThan(panel.right - fold.right);
  expect(getComputedStyle(row(el, milk.id)!.querySelector(".arrow")!).transform).not.toBe("none");

  // Site-written text is wrapped so "+2" and the like keep their order beside the panel's own words.
  for (const sel of [".what", ".before", ".after", ".reason"])
    expect(row(el, milk.id)!.querySelector(sel)!.localName, sel).toBe("bdi");
  expect(root(el).querySelector(".words")!.localName).toBe("bdi");

  // No physical side is named anywhere in the panel's CSS.
  const css = root(el)
    .adoptedStyleSheets.flatMap((s) => [...s.cssRules])
    .map((r) => r.cssText)
    .join("\n");

  expect(css).not.toMatch(
    /(^|[\s;{])(left|right|margin-left|margin-right|padding-left|padding-right|border-left|border-right)\s*:/,
  );
  expect(css).not.toMatch(/text-align:\s*(left|right)/);
});

const fold_ = (el: HTMLElement) => root(el).querySelector<HTMLButtonElement>("button.fold")!;

it("reflows at 320 by 256 (400% zoom): no sideways scroll, nothing sticky, and the whole panel scrolls as one", async () => {
  const el = review("collapsible");
  await run();
  await page.viewport(320, 256);

  try {
    await tick(50);
    const panel = root(el).querySelector<HTMLElement>(".panel")!;
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
    expect(panel.getBoundingClientRect().right).toBeLessThanOrEqual(320);
    expect(panel.getBoundingClientRect().height).toBeLessThanOrEqual(256);
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);

    for (const sel of [".top", ".foot"])
      expect(getComputedStyle(root(el).querySelector(sel)!).position, sel).toBe("static");
    // Scrolled to the end, the footer and the last row are both inside the panel.
    expect(panel.scrollHeight).toBeGreaterThan(panel.clientHeight);
    panel.scrollTop = panel.scrollHeight;
    const box = panel.getBoundingClientRect();
    const foot = root(el).querySelector<HTMLElement>(".foot")!.getBoundingClientRect();
    expect(foot.bottom).toBeLessThanOrEqual(box.bottom + 1);
    expect(foot.top).toBeGreaterThanOrEqual(box.top);
    // Scrolled back, the title is reachable too.
    panel.scrollTop = 0;
    expect(root(el).querySelector<HTMLElement>(".title")!.getBoundingClientRect().top).toBeGreaterThanOrEqual(box.top);
  } finally {
    await page.viewport(414, 896);
  }
});

it("at a normal height the header and its pin stay in view while the trail scrolls under them", async () => {
  const el = review();
  await run();
  await tick(20);
  expect(getComputedStyle(root(el).querySelector(".top")!).position).toBe("sticky");
  expect(getComputedStyle(root(el).querySelector(".foot")!).position).toBe("sticky");
});

it("text.working and text.title take {agent}; title applies only once the run has ended with a change still applied", async () => {
  use({ text: { working: "{agent} is changing your cart", title: "{agent} changed your cart" } });
  const el = review();
  ledger.startBatch("Shop", agent);
  const a = await ledger.record(add("eggs", "Free-range eggs"));
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent is changing your cart");
  ledger.endBatch();
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent changed your cart");
  await ledger.revert(a.id);
  expect(root(el).querySelector("h2")!.textContent).toBe("You undid the change");
});

it("an empty working or title keeps the built-in heading, so the panel region keeps its name", async () => {
  use({ text: { working: "", title: "" } });
  const el = review();
  ledger.startBatch("Shop", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent is working");
  ledger.endBatch();
  expect(root(el).querySelector("h2")!.textContent).toBe("Shopping agent made 1 change");
});

it("an empty note shows nothing, and an empty label keeps the control's default name", async () => {
  use({ text: { gateNote: "", reversibleNote: "", gotoLabel: "" } });
  const el = review();
  const { o } = await run();
  expect(row(el, o.id)!.textContent).not.toContain("Only you can do this");
  expect(root(el).textContent).not.toContain("You can undo any of these");
  expect(button(el, "Review and confirm: Place the order")).not.toBeNull();
});
