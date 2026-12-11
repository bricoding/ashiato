import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { focusedName, listenAnnouncements, liveRegions, verifyRun } from "@ashiato/verify";

// No test may leave an uncaught page error, from before the first load (verifyRun only listens during its run).
const pageErrors = new WeakMap<Page, string[]>();

test.beforeEach(({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
});

test.afterEach(({ page }) => {
  expect(pageErrors.get(page), "uncaught page errors").toEqual([]);
});

/** The grocery story through @ashiato/verify. */
async function verifyGrocery(page: Page) {
  await page.goto("/?idle");
  await page.waitForFunction(() => "groceryExample" in window);

  return verifyRun(page, {
    scope: page.locator("main"),
    // The person is somewhere on the page; the agent must not move them.
    person: page.locator("#reset"),
    run: () => page.evaluate(() => window.groceryExample.run()),
    records: () => page.evaluate(() => window.groceryExample.records()),
    review: page.locator('ashi-review[surface="site"]'),
    provenance: /by agent/,
  });
}

/** The same run, for tests that go on from there: built from @ashiato/verify's building blocks. */
async function scriptedRun(page: Page) {
  await page.goto("/?idle");
  await page.waitForFunction(() => "groceryExample" in window);
  const heard = await listenAnnouncements(page);
  await page.locator("#reset").focus();
  const main = page.locator("main");
  const before = await main.ariaSnapshot();

  await page.evaluate(() => window.groceryExample.run());
  await expect.poll(heard).toHaveLength(1);
  const after = await main.ariaSnapshot();
  const records = await page.evaluate(() => window.groceryExample.records());

  return { before, after, records, heard };
}

test("a scripted agent run is visible, announced once, keeps focus and leaves the order pending", async ({ page }) => {
  // Label in the diff, state in text, keyboard reach from ashi-review, one announcement, one live
  // region, focus kept, every irreversible record still pending, no page errors.
  const { failures, records, heard } = await verifyGrocery(page);
  expect(failures).toEqual([]);
  expect(records.filter((r) => r.status === "applied").length).toBeGreaterThan(0);

  // The grocery story's own words.
  expect(heard).toEqual([
    "Shopping agent made 8 changes to your cart. 1 needs your review. Checkout is waiting for you.",
  ]);
  await expect(page.locator("ashi-announcer")).toHaveText(/Shopping agent made 8 changes/);
  await expect(page.locator('ashi-mark[target="line-almond-milk"]')).toContainText("Substituted by agent · check this");

  // An agent's attempt to confirm is refused, and the order stays pending.
  expect(await page.evaluate(() => window.groceryExample.agentText())).toContain("Do not report this as done.");
  await page.getByRole("button", { name: "Ask the agent to place the order" }).click();
  await expect(page.locator("#agent-log")).toContainText(
    "refused: This action needs the person to verify on the site.",
  );
  const again = await page.evaluate(() => window.groceryExample.records());
  expect(again.find((r) => r.risk === "irreversible")?.status).toBe("pending");
  expect(await page.evaluate(() => window.groceryExample.orderPlaced())).toBe(false);
});

test("every applied change can be reached by keyboard from ashi-review, with the item in the button's name", async ({
  page,
}) => {
  const { records } = await scriptedRun(page);
  const review = page.locator('ashi-review[surface="site"]');
  const seen = new Set<string>();
  // The trail is open: start at the first control and Tab through it.
  await review.locator("button").first().focus();

  for (let i = 0; i < 20; i++) {
    const label = await focusedName(page);

    if (label) seen.add(label);
    await page.keyboard.press("Tab");
  }

  for (const r of records.filter((r) => r.status === "applied"))
    expect(seen, r.summary).toContain(`Undo: ${r.summary}`);
});

/** The deepest focused element, through shadow roots: tag and record id. */
const focusedRow = (page: Page) =>
  page.evaluate(() => {
    let el = document.activeElement;

    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;

    return el ? { tag: el.tagName, id: (el as HTMLElement).dataset.id ?? null, body: el === document.body } : null;
  });

test("undoing a change from ashi-review is announced once (then the order's cancellation, D45), keeps focus on its row and clears its mark", async ({
  page,
}) => {
  const { heard, records } = await scriptedRun(page);
  const review = page.locator('ashi-review[surface="site"]');
  await expect(page.locator('ashi-mark[target="line-almond-milk"]')).toContainText("Substituted by agent · check this");
  await review.getByRole("button", { name: "Undo: Swapped oat milk for almond milk" }).click();
  await expect.poll(heard).toHaveLength(3);
  await page.waitForTimeout(1000);
  expect((await heard()).slice(1)).toEqual([
    "Undone: Swapped oat milk for almond milk.",
    "The order was cancelled because the cart changed. Ask the agent to prepare it again.",
  ]);
  const milk = records.find((r) => r.summary === "Swapped oat milk for almond milk")!;
  expect(await focusedRow(page)).toEqual({ tag: "LI", id: milk.id, body: false });
  await expect(page.locator('ashi-mark[target="line-almond-milk"]')).toHaveCount(0);
  await expect(page.locator('ashi-mark[target="line-eggs"]')).toContainText("Added by agent · quantity changed");
});

test('"Show pieces" labels stay out of the accessibility tree and add no live region', async ({ page }) => {
  await scriptedRun(page);
  const main = page.locator("main");

  const withoutToggle = (snap: string) =>
    snap
      .split("\n")
      .filter((l) => !l.includes('checkbox "Show pieces"'))
      .join("\n");

  const off = withoutToggle(await main.ariaSnapshot());
  await page.getByRole("checkbox", { name: "Show pieces" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-annotate", "");
  // The labels are really drawn...
  expect(
    await page
      .locator("ashi-mark")
      .first()
      .evaluate((el) => getComputedStyle(el, "::before").content),
  ).toContain("<ashi-mark>");
  // ...but nothing reaches the accessibility tree.
  expect(withoutToggle(await main.ariaSnapshot())).toBe(off);
  expect(await liveRegions(page)).toHaveLength(1);
});

test("switching brand changes Ashiato tokens only: same shapes, same text, same tree", async ({ page }) => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../../packages/elements/ashiato.manifest.json", import.meta.url), "utf8"),
  ) as { tokens: { cssVar: string }[] };

  const vars = manifest.tokens.map((t) => t.cssVar);
  await scriptedRun(page);

  const look = () =>
    page.evaluate((vars) => {
      const marks = [...document.querySelectorAll("ashi-mark")].map((m) => {
        const cs = getComputedStyle(m);
        const badge = m.querySelector(".ashi-mark-badge");
        const dot = badge && getComputedStyle(badge, "::before");

        return {
          target: m.getAttribute("target"),
          states: m
            .getAttributeNames()
            .filter((n) => n.startsWith("data-state-"))
            .sort(),
          stripe: `${cs.borderInlineStartStyle} ${cs.borderInlineStartWidth}`,
          badge: badge?.textContent ?? null,
          shape:
            dot &&
            `${dot.borderRadius} ${dot.transform} ${dot.width} ${dot.height} ${dot.borderStyle} ${dot.borderWidth}`,
        };
      });

      const demo = getComputedStyle(document.getElementById("demo")!);

      return { marks, tokens: Object.fromEntries(vars.map((v) => [v, demo.getPropertyValue(v).trim()])) };
    }, vars);

  const cart = page.locator("#cart-list");

  const fresh = await look();
  const freshTree = await cart.ariaSnapshot();
  const states = new Set(fresh.marks.flatMap((m) => m.states));
  expect(states).toContain("data-state-agent-applied");
  expect(states).toContain("data-state-agent-flagged");

  await page.getByText("Northwind Grocer", { exact: true }).click();
  await expect(page.locator("#demo")).toHaveClass(/brand-northwind/);
  const northwind = await look();

  expect(northwind.marks).toEqual(fresh.marks);
  expect(await cart.ariaSnapshot()).toBe(freshTree);
  const changed = vars.filter((v) => northwind.tokens[v] !== fresh.tokens[v]);
  expect(changed.length, "no --ashi-* token changed").toBeGreaterThan(0);

  for (const v of vars) expect(fresh.tokens[v], `${v} is set by the fresh theme`).not.toBe("");
});

test("Undo all reverts every applied record with one announcement, and declines the run's pending order (D45)", async ({
  page,
}) => {
  const { heard, records } = await scriptedRun(page);
  const applied = records.filter((r) => r.status === "applied");
  expect(applied).toHaveLength(8);
  await page.locator('ashi-review[surface="site"]').getByRole("button", { name: "Undo all 8 changes" }).click();
  await expect.poll(heard).toHaveLength(3);
  await page.waitForTimeout(1000);
  expect(await heard()).toEqual([
    expect.stringContaining("Shopping agent made 8 changes"),
    "Undone: 8 changes.",
    "The order was cancelled because the cart changed. Ask the agent to prepare it again.",
  ]);
  const after = await page.evaluate(() => window.groceryExample.records());

  for (const r of applied) expect(after.find((x) => x.id === r.id)?.status, r.summary).toBe("reverted");
  expect(after.find((r) => r.risk === "irreversible")?.status).toBe("declined");
  await expect(page.locator("ashi-mark")).toHaveCount(0);
  expect((await focusedRow(page))?.body).toBe(false);
});

test("the harness panel has no confirm, place or decline control, and links back to the site's gate", async ({
  page,
}) => {
  await scriptedRun(page);
  const harness = page.locator('ashi-review[surface="harness"]');

  // A pinned entry only jumps to its row in the trail; it is not an action.
  const names = await harness
    .locator("button:not(.pin-entry)")
    .evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label") ?? b.textContent ?? ""));

  expect(names.length).toBeGreaterThan(0);
  expect(names.filter((n) => /confirm|place|decline/i.test(n))).toEqual([]);
  const link = harness.getByRole("link", { name: /Open Fresh Market to confirm/ });
  await expect(link).toHaveAttribute("href", "#gate");
  await page.getByText("Northwind Grocer", { exact: true }).click();
  await expect(harness.getByRole("link", { name: /Open Northwind Grocer to confirm/ })).toBeVisible();
  await harness.getByRole("link", { name: /to confirm/ }).click();
  await expect(page.locator("#gate")).toBeFocused();
});

test("the site review's go-to-confirm button focuses the site's own gate", async ({ page }) => {
  await scriptedRun(page);
  await page
    .locator('ashi-review[surface="site"]')
    .getByRole("button", { name: "Review order: Place the order" })
    .click();
  await expect(page.locator("#gate")).toBeFocused();
});

test("switching brand mid-run keeps the presence label's active target, and the harness link shows the new brand", async ({
  page,
}) => {
  await page.goto("/?idle");
  await page.locator("#replay").click(); // a run with a delay between steps

  // Wait for a step with an active target, then switch and read in the same turn, before the agent's
  // next step sets the active target again.
  const [before, after] = (await (
    await page.waitForFunction(
      () => {
        // The shadow root's text, without its styles, so ashi-presence can change its markup.
        const root = document.querySelector("ashi-presence")!.shadowRoot!;

        const read = () =>
          [...root.childNodes]
            .filter((n) => n.nodeName !== "STYLE")
            .map((n) => n.textContent)
            .join("")
            .trim();

        const was = read();

        if (!/is working in your cart · /.test(was)) return false;
        document.getElementById("brand-northwind")!.click();

        return [was, read()];
      },
      undefined,
      { polling: 10 },
    )
  ).jsonValue()) as [string, string];

  expect(before).toMatch(/is working in your cart · /);
  expect(after).toBe(before);
  const harness = page.locator('ashi-review[surface="harness"]');
  await expect(harness.getByRole("link", { name: /Open Northwind Grocer to confirm/ })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByText("Fresh Market", { exact: true }).click();
  await expect(harness.getByRole("link", { name: /Open Fresh Market to confirm/ })).toBeVisible();
});

test("the harness link focuses the site's gate on every click, not only the first", async ({ page }) => {
  await scriptedRun(page);
  const link = page.locator('ashi-review[surface="harness"]').getByRole("link", { name: /to confirm/ });
  await link.click();
  await expect(page.locator("#gate")).toBeFocused();
  await page.locator("#reset").focus();
  await link.click();
  await expect(page.locator("#gate")).toBeFocused();
});
