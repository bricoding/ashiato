import { defineConfig, devices } from "@playwright/test";
import { withGuidepup } from "@guidepup/playwright";

// The screen-reader e2e test (D44): `pnpm --dir packages/verify-sr test:sr`, in CI only (the
// screen-reader workflow sets the screen reader up first). One test at a time, headed (withGuidepup).
const FIXTURE_PORT = Number(process.env.ASHIATO_SR_PORT ?? 4321);
const GROCERY_PORT = Number(process.env.ASHIATO_GROCERY_PORT ?? 4322);

process.env.ASHIATO_GROCERY_ENROL_CODE ??= "test-enrol-code";

export default withGuidepup(
  defineConfig({
    testDir: "e2e",
    forbidOnly: !!process.env.CI,
    retries: 0,
    // A run under a screen reader is slow: page load, a slow scripted run, settling, then the walk.
    timeout: 180_000,
    reporter: process.env.CI ? [["github"], ["list"]] : "list",
    use: { trace: "on", video: "retain-on-failure" },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
    webServer: [
      {
        command: `pnpm exec vite fixtures --port ${FIXTURE_PORT} --strictPort`,
        url: `http://localhost:${FIXTURE_PORT}/index.html`,
        reuseExistingServer: !process.env.CI,
      },
      {
        command: `pnpm --dir ../../examples/grocery exec vite --port ${GROCERY_PORT} --strictPort`,
        url: `http://localhost:${GROCERY_PORT}`,
        reuseExistingServer: !process.env.CI,
      },
    ],
  }),
);
