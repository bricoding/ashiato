import { defineConfig, devices } from "@playwright/test";

// Its own port (4231–4239 for this package), so it never collides with grocery or verify.
const PORT = Number(process.env.ASHIATO_REMOTE_PORT ?? 4231);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec vite --config fixtures/vite.config.ts --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
  },
});
