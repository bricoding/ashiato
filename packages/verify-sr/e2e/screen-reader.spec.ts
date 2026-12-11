// The screen-reader transcript diff under real NVDA (WP5b). CI only: `pnpm --dir packages/verify-sr test:sr`
// after `@guidepup/setup`. Never run it on a developer's machine: the setup changes system settings.
import { writeFileSync } from "node:fs";
import { expect } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";
import { nvdaTest as test } from "@guidepup/playwright";
import type { NVDAPlaywright } from "@guidepup/playwright";
import { summaryFor } from "../fixtures/summary.js";
import type { SrCheck } from "../src/index.js";
import { nvdaSpeechTap, runUnderScreenReader } from "../src/run.js";
import type { Driver, SrReport, Story } from "../src/run.js";

const FIXTURE = `http://localhost:${Number(process.env.ASHIATO_SR_PORT ?? 4321)}`;
const GROCERY = `http://localhost:${Number(process.env.ASHIATO_GROCERY_PORT ?? 4322)}`;

/** Keeps the phrase log (the shape the committed fixtures in fixtures/logs/ use) next to the trace. */
async function keep(info: TestInfo, name: string, report: SrReport, want: SrCheck[]) {
  const path = info.outputPath(`${name}.phrases.json`);
  writeFileSync(path, JSON.stringify({ log: report.log, records: report.records, expect: want }, null, 2));
  await info.attach(`${name} phrase log`, { path, contentType: "application/json" });
}

async function drive(page: Page, nvda: NVDAPlaywright, story: Story): Promise<SrReport> {
  const speech = await nvdaSpeechTap();

  try {
    const driver: Driver = { reader: nvda, speech };

    // Open the page first so NVDA is in the browser's web content before the run.
    return await runUnderScreenReader(page, driver, {
      ...story,
      ready: async (p) => {
        await story.ready?.(p);
        await nvda.navigateToWebContent();
      },
    });
  } finally {
    await speech.stop();
  }
}

const fixtureStory = (flag: string | null): Story => ({
  path: `${FIXTURE}/index.html${flag ? `?${flag}` : ""}`,
  ready: (p) => p.waitForFunction(() => "srFixture" in window).then(() => {}),
  run: ({ page }) =>
    page.evaluate(() => {
      void window.srFixture.run();
    }),
  records: (p) => p.evaluate(() => window.srFixture.records()),
  review: 'ashi-review[surface="site"]',
  summaryFor,
});

test.describe("grocery story", () => {
  test("NVDA speaks the summary once, nothing during the run, and every Undo with its item", async ({
    page,
    nvda,
  }, info) => {
    const report = await drive(page, nvda, {
      path: `${GROCERY}/?idle`,
      ready: (p) => p.waitForFunction(() => "groceryExample" in window).then(() => {}),
      // The person starts the replay (a run with a delay between steps) from the keyboard.
      run: async ({ page, press }) => {
        await page.locator("#replay").focus();
        await press("Enter");
      },
      records: (p) => p.evaluate(() => window.groceryExample.records()),
      review: 'ashi-review[surface="site"]',
    });

    await keep(info, "grocery", report, []);
    expect(report.log.announced[0]).toMatch(/Shopping agent made 8 changes/);
    expect(report.failures).toEqual([]);
  });
});

// Each broken variant must fail its own check and only that one; the good page none.
const VARIANTS: [string | null, SrCheck[]][] = [
  [null, []],
  ["unannounced", ["sr-summary-once"]],
  ["doubled", ["sr-summary-once"]],
  ["chatty", ["sr-silent-during-run"]],
  ["unnamed-undo", ["sr-undo-spoken", "sr-undo-spoken"]],
];

test.describe("fixture variants", () => {
  for (const [flag, want] of VARIANTS) {
    test(`${flag ? `?${flag}` : "the good page"} reports ${want.length ? want.join(", ") : "nothing"}`, async ({
      page,
      nvda,
    }, info) => {
      const report = await drive(page, nvda, fixtureStory(flag));
      await keep(info, flag ?? "good", report, want);

      // The announcement itself must match the records (a wrong count must fail), wherever there is an announcer.
      if (flag !== "unannounced") expect(report.log.announced[0]).toBe(summaryFor(report.records));
      expect(
        report.failures.map((f) => f.check),
        JSON.stringify(report.failures, null, 2),
      ).toEqual(want);
    });
  }
});

declare global {
  interface Window {
    // srFixture is declared by fixtures/sr.ts; the grocery page's hook is declared here.
    groceryExample: { run(): Promise<void>; records(): import("@ashiato/core").ChangeRecord[] };
  }
}
