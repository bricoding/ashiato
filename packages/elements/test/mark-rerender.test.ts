import { afterEach, expect, it } from "vitest";
import { connect } from "../src/index.js";
import { add, grocerLedger, mount, tick } from "./helpers.js";

let off: () => void;

afterEach(() => off?.());

// A framework re-render rewrites the stable child's contents; the badge is a sibling after it.
// `ashi-mark` re-renders on ledger events, so each round also records a change on the same target.
it("keeps one badge, last, when the site re-renders the mark's own content and the mark re-renders", async () => {
  const ledger = grocerLedger();
  off = connect(ledger);
  ledger.startBatch("Reorder my usual groceries", { kind: "agent", name: "Shopping agent", via: "webmcp" });

  const el = mount(
    `<ashi-mark target="line-eggs"><div class="site">Free-range eggs x 1</div></ashi-mark>`,
  ).firstElementChild!;

  await ledger.record(add("eggs", "Free-range eggs"));

  const badges = () => el.querySelectorAll(":scope > .ashi-mark-badge");
  expect(badges()).toHaveLength(1);

  const site = el.querySelector(".site")!;

  for (const qty of [2, 3]) {
    site.textContent = `Free-range eggs x ${qty}`;
    await ledger.record({ ...add("eggs", "Free-range eggs"), action: "cart.setQty", summary: `Set eggs to ${qty}` });
    await tick();
    expect(el.querySelector(".site")).toBe(site);
    expect(site.textContent).toBe(`Free-range eggs x ${qty}`);
    expect(badges()).toHaveLength(1);
    expect(el.lastElementChild).toBe(badges()[0]);
  }

  // A framework that removes a line and adds it back moves the mark out of the DOM and in again.
  const parent = el.parentElement!;
  el.remove();
  parent.append(el);
  await tick();
  expect(el.querySelector(".site")).toBe(site);
  expect(badges()).toHaveLength(1);
  expect(el.lastElementChild).toBe(badges()[0]);
});
