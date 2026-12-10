import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Ports 4311–4319 belong to this example: the server (site page, /mcp, /ashiato) and the fake host.
const PORT = Number(process.env.ASHIATO_MCP_PORT ?? 4311);
const HOST_PORT = Number(process.env.ASHIATO_MCP_HOST_PORT ?? 4312);

// Fixed secrets for tests; the web servers inherit them. Otherwise the server makes them up and prints them.
process.env.ASHIATO_MCP_TOKEN ??= "test-mcp-token";

process.env.ASHIATO_MCP_SIGNIN_CODE ??= "test-signin-code";

process.env.ASHIATO_MCP_ENROL_CODE ??= "test-enrol-code";

process.env.ASHIATO_MCP_IDLE_MS ??= "60000";

// The fake phone's messages ("Send to my phone", D50), one JSON per line; the confirm test reads and clears it.
process.env.ASHIATO_MCP_PHONE_FILE ??= join(tmpdir(), `ashiato-mcp-phone-${PORT}.jsonl`);

export default defineConfig({
  testDir: "e2e",
  // One server, one person, one ledger: the tests share it, so they run in order.
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: `pnpm exec vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}/`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `pnpm exec vite --config e2e/host/vite.config.ts`,
      url: `http://localhost:${HOST_PORT}/`,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
