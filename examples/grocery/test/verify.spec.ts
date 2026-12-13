import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { focusedName, listenAnnouncements, verifyRun } from "@ashiato/verify";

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

  // The order is held for the person.
  expect(await page.evaluate(() => window.groceryExample.agentText())).toContain("Do not report this as done.");
  expect(records.find((r) => r.risk === "irreversible")?.status).toBe("pending");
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
  await expect(page.locator('ashi-mark[target="line-eggs"]')).toContainText("Added by agent");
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
