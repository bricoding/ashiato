// runUnderScreenReader with a fake reader, headless, no screen reader: `pnpm --dir packages/verify-sr test:harness`.
// It checks the harness itself (marks, segmenting, the walk) and that each fixture variant breaks its own
// check, on any OS. It is not a screen-reader result: the real one is e2e/ under NVDA in CI.
import { expect, test } from "@playwright/test";
import { summaryFor } from "../fixtures/summary.js";
import type { SrCheck } from "../src/index.js";
import { runUnderScreenReader } from "../src/run.js";
import type { Story } from "../src/run.js";
import { fakeReader } from "./fake-reader.js";

const FIXTURE = `http://localhost:${Number(process.env.ASHIATO_SR_HARNESS_PORT ?? 4323)}`;
const GROCERY = `http://localhost:${Number(process.env.ASHIATO_SR_HARNESS_GROCERY_PORT ?? 4324)}`;

const quick = { settleMs: 2500, keySettleMs: 150 };

const VARIANTS: [string | null, SrCheck[]][] = [
  [null, []],
  ["unannounced", ["sr-summary-once"]],
  ["doubled", ["sr-summary-once"]],
  ["chatty", ["sr-silent-during-run"]],
  ["unnamed-undo", ["sr-undo-spoken", "sr-undo-spoken"]],
];

for (const [flag, want] of VARIANTS) {
  test(`fixture ${flag ? `?${flag}` : "(good)"} reports ${want.length ? want.join(", ") : "nothing"}`, async ({
    page,
  }) => {
    const story: Story = {
      path: `${FIXTURE}/index.html${flag ? `?${flag}` : ""}`,
      ready: (p) => p.waitForFunction(() => "srFixture" in window).then(() => {}),
      run: ({ page }) =>
        page.evaluate(() => {
          void window.srFixture.run();
        }),
      records: (p) => p.evaluate(() => window.srFixture.records()),
      review: 'ashi-review[surface="site"]',
      summaryFor,
    };

    const report = await runUnderScreenReader(page, fakeReader(page), story, quick);
    expect(report.log.marks.map((m) => m.kind)).toEqual(["batchstart", "batchend", "walk"]);

    // The announcement itself must match the records (a wrong count must fail), wherever there is an announcer.
    if (flag !== "unannounced") expect(report.log.announced[0]).toBe(summaryFor(report.records));
    expect(
      report.failures.map((f) => f.check),
      JSON.stringify(report.failures, null, 2),
    ).toEqual(want);
  });
}

test("grocery: the replay started by a keypress, then the walk reaches every Undo", async ({ page }) => {
  const report = await runUnderScreenReader(
    page,
    fakeReader(page),
    {
      path: `${GROCERY}/?idle`,
      ready: (p) => p.waitForFunction(() => "groceryExample" in window).then(() => {}),
      run: async ({ page, press }) => {
        await page.locator("#replay").focus();
        await press("Enter");
      },
      records: (p) =>
        p.evaluate(() => (window as unknown as { groceryExample: { records(): never } }).groceryExample.records()),
      review: 'ashi-review[surface="site"]',
    },
    quick,
  );

  expect(report.log.marks.map((m) => m.kind).sort()).toEqual(["batchend", "batchstart", "key", "walk"]);
  expect(report.log.announced[0]).toMatch(/Shopping agent made 8 changes/);
  expect(report.failures).toEqual([]);
});
