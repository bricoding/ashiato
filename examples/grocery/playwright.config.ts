import { defineConfig, devices } from "@playwright/test";

// Chromium by default; the nightly run sets ASHIATO_E2E_BROWSERS=firefox,webkit.
const BROWSERS = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
};

const names = (process.env.ASHIATO_E2E_BROWSERS ?? "chromium").split(",") as (keyof typeof BROWSERS)[];

const PORT = Number(process.env.ASHIATO_GROCERY_PORT ?? 4179);

export default defineConfig({
  testDir: "test",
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
