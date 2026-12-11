import { defineConfig, devices } from "@playwright/test";

// The fixture server has its own port, so it never collides with the grocery example's (ASHIATO_GROCERY_PORT).
const PORT = Number(process.env.ASHIATO_VERIFY_PORT ?? 4180);

export default defineConfig({
  testDir: "test",
  // The token report is on hold (SPEC.md D60): `pnpm test:on-hold` sets ASHIATO_ON_HOLD=1 and runs only these.
  ...(process.env.ASHIATO_ON_HOLD
    ? { testMatch: /tokens\.(test|spec)\.ts$/ }
    : { testIgnore: /tokens\.(test|spec)\.ts$/ }),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec vite fixtures --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/good.html`,
    reuseExistingServer: !process.env.CI,
  },
});
