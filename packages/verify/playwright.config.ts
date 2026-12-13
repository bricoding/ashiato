import { defineConfig, devices } from "@playwright/test";

// The fixture server has its own port, so it never collides with the grocery example's (ASHIATO_GROCERY_PORT).
const PORT = Number(process.env.ASHIATO_VERIFY_PORT ?? 4180);

export default defineConfig({
  testDir: "test",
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
