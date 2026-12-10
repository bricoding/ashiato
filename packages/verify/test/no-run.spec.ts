import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { Check, Report } from "../src/index.js";
import { verifyRun } from "../src/index.js";

// verifyRun's no-run mode (D54): a page the person opens later, with no agent running (a history
// page, a standalone confirm page). `window.historyFixture` is declared in fixtures/history.ts.

async function verifyHistory(page: Page, query = ""): Promise<Report> {
  await page.goto(`/history.html${query}`);
  await page.waitForFunction(() => "historyFixture" in window);

  return verifyRun(page, {
    scope: page.locator("main"),
    focus: page.locator("#title"),
    records: () => page.evaluate(() => window.historyFixture.records()),
    review: page.locator("ashi-review"),
    settleMs: 300,
  });
}

const checks = (r: Report) => [...new Set(r.failures.map((f) => f.check))].sort();

test("the good history page has no failures; nothing is announced and focus is where the page put it", async ({
  page,
}) => {
  const report = await verifyHistory(page);
  expect(report.failures).toEqual([]);
  expect(report.heard).toEqual([]);
  expect(report.records.map((r) => r.status)).toEqual(["applied", "applied", "reverted", "pending", "declined"]);
});

const BROKEN: [query: string, check: Check, why: string][] = [
  ["no-focus", "focus-on-load", "nothing takes focus on load"],
  ["no-state", "state-in-text", "a record past its undo time doesn't say it is final"],
  ["read-only", "keyboard", "an undoable change with no Undo reachable by keyboard"],
  ["announces", "announced-once", "the page speaks on load"],
  ["two-regions", "one-live-region", "a second live region"],
  ["throws", "page-error", "an uncaught error after load"],
];

for (const [query, check, why] of BROKEN) {
  test(`no-run ?${query} (${why}) fails ${check} and nothing else`, async ({ page }) => {
    const report = await verifyHistory(page, `?${query}`);
    expect(checks(report)).toEqual([check]);

    for (const f of report.failures) expect(f.message).not.toBe("");
  });
}

test("no-run ?no-state names the record", async ({ page }) => {
  const report = await verifyHistory(page, "?no-state");
  expect(report.failures.map((f) => report.records.find((r) => r.id === f.record)?.summary)).toEqual([
    "Added Free-range eggs",
  ]);
});
