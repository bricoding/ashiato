import { defineConfig, devices } from "@playwright/test";

// Chromium by default; the nightly run sets ASHIATO_E2E_BROWSERS=firefox,webkit.
const BROWSERS = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
};

const names = (process.env.ASHIATO_E2E_BROWSERS ?? "chromium").split(",") as (keyof typeof BROWSERS)[];

const PORT = Number(process.env.ASHIATO_GROCERY_PORT ?? 4179);

// The passkey enrolment code the dev server would otherwise make up and print. Tests read it from here;
// the web server inherits it.
process.env.ASHIATO_GROCERY_ENROL_CODE ??= "test-enrol-code";

export default defineConfig({
  testDir: "test",
  // The token report is on hold (docs/SPEC.md, Version 2: D60): `pnpm test:on-hold` sets ASHIATO_ON_HOLD=1 and runs only these.
  ...(process.env.ASHIATO_ON_HOLD
    ? { testMatch: /tokens\.(test|spec)\.ts$/ }
    : { testIgnore: /tokens\.(test|spec)\.ts$/ }),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: names.map((name) => ({ name, use: { ...BROWSERS[name] } })),
  webServer: {
    command: `pnpm exec vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
