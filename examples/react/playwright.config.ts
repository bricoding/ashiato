import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.ASHIATO_REACT_PORT ?? 4186);

// The enrolment code the reused grocery passkey server would otherwise make up and print. The web server inherits it.
process.env.ASHIATO_GROCERY_ENROL_CODE ??= "react-enrol-code";

export default defineConfig({
  testDir: "test",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
