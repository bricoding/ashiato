import { afterEach, beforeEach, expect, it } from "vitest";
import type { Ledger } from "@ashiato/core";
import { connect } from "../src/index.js";
import type { ConnectOptions } from "../src/index.js";
import { add, agent, grocerLedger, mount, order } from "./helpers.js";

let ledger: Ledger;
let off: () => void;

const use = (opts: ConnectOptions = {}) => {
  off?.();
  ledger = grocerLedger();
  off = connect(ledger, opts);

  return ledger;
};

beforeEach(() => {
  use();
  ledger.startBatch("Reorder my usual groceries", agent);
});

afterEach(() => off());

const STATES = ["agent-applied", "agent-flagged", "agent-active", "reviewed"] as const;

/** The states the element exposes, checked both ways: `:state()` and the `data-state-*` mirror. */
function states(el: Element): string[] {
  return STATES.filter((s) => {
    const viaState = el.matches(`:state(${s})`);
    expect(el.hasAttribute(`data-state-${s}`), `data-state-${s} mirrors :state(${s})`).toBe(viaState);

    return viaState;
  });
}

const badge = (el: Element) => el.querySelector(":scope > .ashi-mark-badge")?.textContent ?? null;

const markFor = (target = "line-eggs", attrs = "") =>
  mount(`<ashi-mark target="${target}" ${attrs}><span class="site">Free-range eggs</span></ashi-mark>`)
    .firstElementChild!;

it("is light DOM and declares no role and no live region", () => {
  const el = markFor();
  expect(el.shadowRoot).toBeNull();

  for (const a of ["role", "aria-live", "aria-atomic"]) expect(el.hasAttribute(a)).toBe(false);
});

it("shows nothing until an agent change is applied to its target", async () => {
  const el = markFor();
  await ledger.record(add("bread", "Sourdough loaf"));
  expect(states(el)).toEqual([]);
  expect(badge(el)).toBeNull();
});

it("marks an applied change with a state and a text badge", async () => {
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(states(el)).toEqual(["agent-applied"]);
  expect(badge(el)).toBe("Changed by agent");
  // The site's own markup is untouched; the badge comes last.
  expect(el.firstElementChild!.className).toBe("site");
  expect(el.lastElementChild!.className).toBe("ashi-mark-badge");
});

it("flags a change the agent flagged, until the person keeps it", async () => {
  const el = markFor();
  const r = await ledger.record(add("eggs", "Free-range eggs", { flag: { reason: "Picked a different size" } }));
  expect(states(el)).toEqual(["agent-flagged"]);
  expect(badge(el)).toBe("Changed by agent · check this");
  ledger.keep(r.id);
  expect(states(el)).toEqual(["agent-applied", "reviewed"]);
  expect(badge(el)).toBe("Changed by agent · you kept this");
});

it("clears when the change is undone", async () => {
  const el = markFor();
  const r = await ledger.record(add("eggs", "Free-range eggs"));
  await ledger.revert(r.id);
  expect(states(el)).toEqual([]);
  expect(badge(el)).toBeNull();
});

it("does not mark pending work or reads", async () => {
  const el = markFor("order");
  await ledger.record(order);
  await ledger.record({
    action: "history.read",
    target: { id: "order", label: "Order" },
    after: null,
    summary: "Read",
  });
  expect(states(el)).toEqual([]);
  expect(badge(el)).toBeNull();
});

it("shows where the agent is working now", () => {
  const el = markFor();
  ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
  expect(states(el)).toEqual(["agent-active"]);
  ledger.setActive({ id: "line-bread", label: "Sourdough loaf" });
  expect(states(el)).toEqual([]);
});

it("uses the site's mark text, with fixed suffixes", async () => {
  use({ text: { mark: { "cart.setQty": "Quantity changed by agent", "cart.add": "Added by agent" } } });
  ledger.startBatch("x", agent);
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs", { flag: { reason: "?" } }));
  expect(badge(el)).toBe("Added by agent · check this");
});

it("a mark map falls back to the default for an action it doesn't name, and a string is the same for all", async () => {
  use({ text: { mark: { "cart.setQty": "Quantity changed by agent" } } });
  ledger.startBatch("x", agent);
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(badge(el)).toBe("Changed by agent");
  use({ text: { mark: "{agent} did this" } });
  ledger.startBatch("x", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(badge(markFor())).toBe("Shopping agent did this");
});

it("a mark map with no prototype works, and an action named like an Object member gets the default", async () => {
  const mark: Record<string, string> = Object.create(null);
  mark["cart.add"] = "Added by agent";
  use({ text: { mark } });
  ledger.startBatch("x", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(badge(markFor())).toBe("Added by agent");
  use({ text: { mark: { "cart.setQty": "Quantity changed" } } });
  ledger.register("toString", { risk: "reversible", apply: () => {}, revert: () => {} });
  ledger.startBatch("x", agent);
  await ledger.record({
    action: "toString",
    target: { id: "line-eggs", label: "Eggs" },
    before: 1,
    after: 2,
    summary: "s",
  });
  expect(badge(markFor())).toBe("Changed by agent");
});

it("fills {agent} literally, even when the name has $ patterns", async () => {
  use({ text: { mark: "{agent} did this" } });
  ledger.startBatch("x", { ...agent, name: "Bot $& co" });
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(badge(markFor())).toBe("Bot $& co did this");
});

it('an empty mark text draws no badge, but keeps the states and the "check this" suffix', async () => {
  use({ text: { mark: "" } });
  ledger.startBatch("x", agent);
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(states(el)).toEqual(["agent-applied"]);
  expect(badge(el)).toBeNull();
  await ledger.record(add("eggs", "Free-range eggs", { flag: { reason: "?" } }));
  expect(badge(el)).toBe("check this");
});

it("follows a changed target attribute", async () => {
  const el = markFor("line-bread");
  await ledger.record(add("eggs", "Free-range eggs"));
  el.setAttribute("target", "line-eggs");
  expect(states(el)).toEqual(["agent-applied"]);
});

it("rebinds when the ledger is swapped", async () => {
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs"));
  use();
  expect(states(el)).toEqual([]);
  expect(badge(el)).toBeNull();
});

it("reads a named ledger through its ledger attribute", async () => {
  const other = grocerLedger();
  const offOther = connect(other, { name: "admin" });
  const el = markFor("line-eggs", 'ledger="admin"');
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(states(el)).toEqual([]);
  other.startBatch("y", agent);
  await other.record(add("eggs", "Free-range eggs"));
  expect(states(el)).toEqual(["agent-applied"]);
  offOther();
});

it("stops listening when removed, and catches up when put back", async () => {
  const el = markFor();
  const parent = el.parentElement!;
  el.remove();
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(states(el)).toEqual([]);
  parent.append(el);
  expect(states(el)).toEqual(["agent-applied"]);
});

it("a list the site re-renders from scratch: each new mark shows the ledger's state at once", async () => {
  const list = mount("");
  const render = () => {
    list.innerHTML = ["eggs", "bread"]
      .map((sku) => `<li><ashi-mark target="line-${sku}"><span class="site">${sku}</span></ashi-mark></li>`)
      .join("");
  };

  render();
  await ledger.record(add("eggs", "Free-range eggs"));
  // The site throws its rows away and draws new ones, marks included: they hold no state of their own.
  render();
  const [eggs, bread] = [...list.querySelectorAll("ashi-mark")];
  expect(states(eggs!)).toEqual(["agent-applied"]);
  expect(badge(eggs!)).toBe("Changed by agent");
  expect(states(bread!)).toEqual([]);
});

it("never sits between a label and its control", async () => {
  const root = mount(`<ashi-mark target="line-eggs"><label for="qty">Eggs</label><input id="qty"></ashi-mark>`);
  await ledger.record(add("eggs", "Free-range eggs"));
  const input = root.querySelector("input")!;
  expect(input.labels?.[0]?.textContent).toBe("Eggs");
});

it("an agent change never moves focus", async () => {
  const root = mount(
    `<button id="b">Elsewhere</button><ashi-mark target="line-eggs"><button>Eggs</button></ashi-mark>`,
  );

  root.querySelector<HTMLButtonElement>("#b")!.focus();
  await ledger.record(add("eggs", "Free-range eggs"));
  ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
  expect(document.activeElement?.id).toBe("b");
});

it("shows provenance by form: a solid stripe when applied, a double stripe and a diamond badge when flagged", async () => {
  const el = markFor();
  const r = await ledger.record(add("eggs", "Free-range eggs"));
  expect(getComputedStyle(el).borderInlineStartStyle).toBe("solid");
  await ledger.revert(r.id);
  await ledger.record(add("eggs", "Free-range eggs", { flag: { reason: "?" } }));
  expect(getComputedStyle(el).borderInlineStartStyle).toBe("double");
  expect(getComputedStyle(el.querySelector(".ashi-mark-badge")!, "::before").transform).not.toBe("none");
});

it("mirrors in a right-to-left page: the stripe and its rounded end swap sides", async () => {
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs"));
  el.setAttribute("dir", "rtl");
  const s = getComputedStyle(el);
  expect(s.borderRightStyle).toBe("solid");
  expect(s.borderLeftStyle).toBe("none");
  expect(s.borderTopLeftRadius).toBe("4px");
  expect(s.borderTopRightRadius).toBe("0px");
});
