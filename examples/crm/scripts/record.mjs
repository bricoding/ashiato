/**
 * Records the hosted demo as a short silent video for the docs site (site/public/demo.webm, with a poster frame, demo-poster.png).
 * It drives the real page, so the video can't drift from the demo: `pnpm --dir examples/crm record`.
 * Playwright's recording has no mouse pointer or captions, so the script draws both on the page.
 */
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const PORT = Number(process.env.ASHIATO_CRM_RECORD_PORT ?? 4189);
const OUT = fileURLToPath(new URL("../../../site/public/demo.webm", import.meta.url));
const POSTER_OUT = fileURLToPath(new URL("../../../site/public/demo-poster.png", import.meta.url));
const root = fileURLToPath(new URL("..", import.meta.url));
const SIZE = { width: 1280, height: 800 };

const server = await createServer({ root, server: { port: PORT, strictPort: true }, logLevel: "error" });

await server.listen();

const dir = mkdtempSync(join(tmpdir(), "ashiato-demo-"));
const POSTER = join(dir, "poster.png");
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: SIZE, recordVideo: { dir, size: SIZE } });
const page = await context.newPage();

await page.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText =
      "position:fixed;z-index:99999;inline-size:20px;block-size:20px;margin:-10px 0 0 -10px;border-radius:50%;" +
      "background:rgba(238,233,222,.9);border:2px solid #0e1314;box-shadow:0 1px 4px rgba(0,0,0,.5);pointer-events:none;left:-40px;top:-40px";
    const cap = document.createElement("div");
    cap.id = "rec-caption";
    cap.style.cssText =
      // Kept just above the assistant's bar, which grows while it lists its tool calls.
      "position:fixed;z-index:99998;inset-inline:0;margin-inline:auto;inline-size:max-content;max-inline-size:90vw;" +
      "padding:8px 16px;border-radius:8px;background:#eee9de;color:#10201f;font:600 15px system-ui;" +
      "box-shadow:0 8px 24px rgba(0,0,0,.45);display:none";
    document.body.append(dot, cap);
    new ResizeObserver(([entry]) => {
      cap.style.insetBlockEnd = `${innerHeight - entry.target.getBoundingClientRect().top + 10}px`;
    }).observe(document.getElementById("agent"));
    addEventListener("mousemove", (e) => {
      dot.style.left = `${e.clientX}px`;
      dot.style.top = `${e.clientY}px`;
    });
  });
});

const caption = (text) =>
  page.evaluate((t) => {
    const c = document.getElementById("rec-caption");
    c.textContent = t;
    c.style.display = "block";
  }, text);

const hold = (ms) => page.waitForTimeout(ms);

/** Move the visible pointer to the element, pause, then click. */
async function press(locator) {
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 28 });
  await hold(350);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

let ok = false;

try {
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.crmExample !== undefined);
  await hold(500);
  await page.screenshot({ path: POSTER });
  await caption("A person asks their assistant to tidy the pipeline.");
  await hold(1600);

  await press(page.locator("#run"));
  await caption("The assistant works through the tools the site offers.");
  await page.waitForFunction(() => document.getElementById("asst-msg").textContent.includes("waiting for you"), null, {
    timeout: 30_000,
  });
  await caption("Every change is marked in place. The email waits for the person.");
  await hold(2400);

  await press(page.locator("#calls-sum"));
  await caption("Each tool call, and what the site answered.");
  await hold(2000);
  await press(page.locator("#calls-sum"));
  await hold(600);

  await caption("Any change can be undone from one panel.");
  await press(page.locator("ashi-review").getByRole("button", { name: /^Undo/ }).first());
  await hold(2800);

  await caption("Without Ashiato, the same run changes everything and the emails go out at once.");
  await press(page.locator("label:has(#mode-without)"));
  await press(page.locator("#run"));
  await page.waitForFunction(() => document.getElementById("asst-msg").textContent.startsWith("Done."), null, {
    timeout: 30_000,
  });
  await hold(3000);
  ok = true;
} finally {
  const video = page.video();
  await context.close();

  // A failed run leaves the committed video and poster alone.
  if (ok) {
    copyFileSync(await video.path(), OUT);
    copyFileSync(POSTER, POSTER_OUT);
  }

  await browser.close();
  await server.close();
}

console.log(`Wrote ${OUT}`);
