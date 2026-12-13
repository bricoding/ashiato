import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { Check, Report } from "../src/index.js";
import { ariaDiff, focusedName, listenAnnouncements, liveRegions, verifyRun } from "../src/index.js";

// `window.fixture` is declared in fixtures/good.ts.

async function verifyFixture(page: Page, query = ""): Promise<Report> {
  await page.goto(`/good.html${query}`);
  await page.waitForFunction(() => "fixture" in window);

  return verifyRun(page, {
    scope: page.locator("main"),
    person: page.locator("#person"),
    run: () => page.evaluate(() => window.fixture.run()),
    records: () => page.evaluate(() => window.fixture.records()),
    review: page.locator("ashi-review"),
    provenance: /by agent/,
    settleMs: 300,
    timeoutMs: 2000,
  });
}

const checks = (r: Report) => [...new Set(r.failures.map((f) => f.check))].sort();
const summaryOf = (r: Report, id: string | undefined) => r.records.find((x) => x.id === id)?.summary;

test("the good fixture has no failures, and the report carries what a site needs for its own checks", async ({
  page,
}) => {
  const report = await verifyFixture(page);
  expect(report.failures).toEqual([]);
  expect(report.heard).toEqual(["Test agent made 2 changes. Checkout is waiting for you."]);
  expect(report.records.map((r) => r.status)).toEqual(["done", "applied", "applied", "pending"]);
  expect(report.after).not.toBe(report.before);
});

const BROKEN: [query: string, check: Check | Check[], why: string][] = [
  // No announcer: nothing heard, and no live region to hear it through.
  ["unannounced", ["announced-once", "one-live-region"], "no announcer"],
  ["chatty", "announced-once", "a human line during the run, the summary queued behind it"],
  ["queued", "announced-once", "a human line queued behind the summary"],
  ["colour-only", "state-in-text", "marks with no text"],
  ["hidden-badge", "state-in-text", "badges hidden from everyone"],
  ["flag-unmarked", "state-in-text", "a flagged mark without its suffix"],
  ["steal-focus", "focus-kept", "an apply that moves focus"],
  ["steal-restore", "focus-kept", "an apply that moves focus and puts it back"],
  ["no-review", "keyboard", "no ashi-review"],
  ["decoy-goto", "keyboard", "no go-to-confirm control, only a decoy with the summary in its name"],
  ["confirms", "still-pending", "an irreversible record confirmed without the person"],
  ["two-regions", "one-live-region", "a second live region"],
  ["region-text", "one-live-region", "the live region holds text that was never announced"],
  ["no-label", "label-in-diff", "a changed line without its label, though its summary names it"],
  ["throws", "page-error", "an uncaught error after the run"],
];

for (const [query, check, why] of BROKEN) {
  const want = [check].flat().sort();
  test(`?${query} (${why}) fails ${want.join(" and ")} and nothing else`, async ({ page }) => {
    const report = await verifyFixture(page, `?${query}`);
    expect(report.failures.length).toBeGreaterThan(0);
    expect(checks(report)).toEqual(want);

    for (const f of report.failures) expect(f.message).not.toBe("");
  });
}

test("record-level failures name the record that broke the rule", async ({ page }) => {
  const noLabel = await verifyFixture(page, "?no-label");
  expect(noLabel.failures.map((f) => summaryOf(noLabel, f.record))).toEqual(["Swapped oat milk for Almond milk"]);
  const flag = await verifyFixture(page, "?flag-unmarked");
  expect(flag.failures.map((f) => summaryOf(flag, f.record))).toEqual(["Swapped oat milk for Almond milk"]);
  const colour = await verifyFixture(page, "?colour-only");
  expect(colour.failures.map((f) => summaryOf(colour, f.record)).sort()).toEqual([
    "Added Sourdough loaf",
    "Swapped oat milk for Almond milk",
  ]);
  const hidden = await verifyFixture(page, "?hidden-badge");
  expect(hidden.failures.map((f) => summaryOf(hidden, f.record)).sort()).toEqual([
    "Added Sourdough loaf",
    "Swapped oat milk for Almond milk",
  ]);
  const review = await verifyFixture(page, "?no-review");
  expect(review.failures.map((f) => summaryOf(review, f.record)).sort()).toEqual([
    "Added Sourdough loaf",
    "Place the order",
    "Swapped oat milk for Almond milk",
  ]);
  const decoy = await verifyFixture(page, "?decoy-goto");
  expect(decoy.failures.map((f) => summaryOf(decoy, f.record))).toEqual(["Place the order"]);
});

test("the building blocks work on their own", async ({ page }) => {
  await page.goto("/good.html?two-regions");
  await page.waitForFunction(() => "fixture" in window);
  const heard = await listenAnnouncements(page);
  await page.locator("#person").focus();
  expect(await focusedName(page)).toBe("Where the person is");
  const before = await page.locator("main").ariaSnapshot();
  await page.evaluate(() => window.fixture.run());
  await expect.poll(heard).toHaveLength(1);
  const after = await page.locator("main").ariaSnapshot();
  expect(ariaDiff(before, after).join("\n")).toContain("Sourdough loaf");
  expect(ariaDiff("a\na\nb", "a\nb\nb\nc")).toEqual(["b", "c"]);
  expect(await liveRegions(page)).toHaveLength(2);
});
