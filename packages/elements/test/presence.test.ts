import { afterEach, beforeEach, expect, it } from "vitest";
import { cdp } from "vitest/browser";
import type { Ledger } from "@ashiato/core";
import "../src/on-hold.js";
import { connect } from "../src/index.js";
import type { ConnectOptions } from "../src/index.js";
import { add, agent, grocerLedger, mount, order, tick } from "./helpers.js";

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

afterEach(async () => {
  off();
  document.removeEventListener("ashi-announce", onAnnounce);
  document.body.replaceChildren();
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

const presence = (attrs = 'scope="your cart"') =>
  mount(`<ashi-presence ${attrs}></ashi-presence>`).firstElementChild as HTMLElement;

const text = (el: HTMLElement) => el.shadowRoot!.textContent!.replace(/\s+/g, " ").trim();
const dot = (el: HTMLElement) => el.shadowRoot!.querySelector<HTMLElement>(".dot")!;

function active(el: HTMLElement): boolean {
  const on = el.matches(":state(active)");
  expect(el.hasAttribute("data-state-active"), "data-state-active mirrors :state(active)").toBe(on);

  return on;
}

it("says no agent is here before any run", () => {
  const el = presence();
  expect(text(el)).toBe("No agent here");
  expect(active(el)).toBe(false);
});

it("names the actor and the scope while running, and the active target when there is one", async () => {
  const el = presence();
  ledger.startBatch("Reorder my usual groceries", agent);
  expect(text(el)).toBe("Shopping agent is working in your cart");
  expect(active(el)).toBe(true);
  ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
  expect(text(el)).toBe("Shopping agent is working in your cart · Free-range eggs");
  await ledger.record(add("eggs", "Free-range eggs"));
  ledger.setActive(null);
  expect(text(el)).toBe("Shopping agent is working in your cart");
});

it("without a scope it says only that the agent is working", () => {
  const el = presence("");
  ledger.startBatch("Reorder", agent);
  expect(text(el)).toBe("Shopping agent is working");
});

it("says the run finished, with counts, and is no longer active", async () => {
  const el = presence();
  ledger.startBatch("Reorder", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  await ledger.record(add("almond-milk", "Almond milk", { flag: { reason: "Oat milk was out of stock" } }));
  await ledger.record(order);
  ledger.endBatch();
  expect(text(el)).toBe("Shopping agent finished · 2 changes, 1 to check");
  expect(active(el)).toBe(false);
});

it("uses the site's words from connect", async () => {
  use({
    presence: {
      idle: "Nobody's shopping",
      working: (b, t, scope) => `${b.actor.name} in ${scope}${t ? ` (${t.label})` : ""}`,
      finished: (s, b) => `${b.actor.name} done: ${s.applied}`,
    },
  });
  const el = presence();
  expect(text(el)).toBe("Nobody's shopping");
  ledger.startBatch("Reorder", agent);
  ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
  expect(text(el)).toBe("Shopping agent in your cart (Free-range eggs)");
  await ledger.record(add("eggs", "Free-range eggs"));
  ledger.endBatch();
  expect(text(el)).toBe("Shopping agent done: 1");
});

it("is never a live region or status, and causes no announcement", async () => {
  const el = presence();
  expect(el.shadowRoot).not.toBeNull();

  const check = () => {
    for (const n of [el, ...el.shadowRoot!.querySelectorAll("*")]) {
      expect(n.hasAttribute("aria-live"), n.outerHTML).toBe(false);
      expect(["status", "alert", "log"]).not.toContain(n.getAttribute("role"));
    }
  };

  check();
  ledger.startBatch("Reorder", agent);
  ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
  await ledger.record(add("eggs", "Free-range eggs"));
  check();
  ledger.endBatch();
  check();
  await tick(20);
  expect(heard).toEqual([]);
});

it("keeps the .p wrapper the grocery verification test reads", () => {
  const el = presence();
  expect(el.shadowRoot!.querySelector(".p")?.textContent).toBe("No agent here");
});

it("pulses while active, and not at all with reduced motion", async () => {
  const el = presence();
  ledger.startBatch("Reorder", agent);
  expect(getComputedStyle(dot(el)).animationName).not.toBe("none");
  await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
  expect(getComputedStyle(dot(el)).animationName).toBe("none");
  expect(getComputedStyle(el.shadowRoot!.querySelector(".p")!).transitionDuration).toMatch(/^0s/);
});

it("follows a ledger swap through connect", async () => {
  const el = presence();
  ledger.startBatch("Reorder", agent);
  expect(active(el)).toBe(true);
  use();
  expect(text(el)).toBe("No agent here");
  expect(active(el)).toBe(false);
});

it("a text option present but undefined means the default", async () => {
  use({ presence: { idle: undefined, working: undefined, finished: undefined } });
  const el = presence();
  expect(text(el)).toBe("No agent here");
  ledger.startBatch("Reorder my usual groceries", agent);
  expect(text(el)).toBe("Shopping agent is working in your cart");
  await ledger.record(add("eggs", "Free-range eggs"));
  ledger.endBatch();
  expect(text(el)).toBe("Shopping agent finished · 1 change");
});
