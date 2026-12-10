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
  use({
    markText: (recs) =>
      recs.map((r) => r.action).includes("cart.setQty") ? "Quantity changed by agent" : "Added by agent",
  });
  ledger.startBatch("x", agent);
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs", { flag: { reason: "?" } }));
  expect(badge(el)).toBe("Added by agent · check this");
});

it('badge="none" keeps the states and draws no badge', async () => {
  const el = markFor("line-eggs", 'badge="none"');
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(states(el)).toEqual(["agent-applied"]);
  expect(badge(el)).toBeNull();
  el.removeAttribute("badge");
  expect(badge(el)).toBe("Changed by agent");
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

it("draws its badge as a filled tag with 4px corners in the panel font, and the stripe end on logical corners", async () => {
  const el = markFor();
  await ledger.record(add("eggs", "Free-range eggs"));
  const b = getComputedStyle(el.querySelector(".ashi-mark-badge")!);
  expect(b.borderTopLeftRadius).toBe("4px");
  expect(b.backgroundColor).toBe("rgb(232, 87, 140)");
  expect(b.color).toBe("rgb(21, 18, 30)");
  expect(b.fontFamily).toContain("system-ui");
  const m = getComputedStyle(el);
  expect(m.borderStartEndRadius).toBe("4px");
  expect(m.borderEndEndRadius).toBe("4px");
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
