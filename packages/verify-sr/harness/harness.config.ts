import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// The fake-reader harness test (no screen reader): `pnpm --dir packages/verify-sr test:harness`.
const FIXTURE_PORT = Number(process.env.ASHIATO_SR_HARNESS_PORT ?? 4323);
const GROCERY_PORT = Number(process.env.ASHIATO_SR_HARNESS_GROCERY_PORT ?? 4324);
const MCP_PORT = Number(process.env.ASHIATO_SR_HARNESS_MCP_PORT ?? 4325);
const MCP_HOST_PORT = Number(process.env.ASHIATO_SR_HARNESS_MCP_HOST_PORT ?? 4326);

// The sample MCP server and its fake host, with their own secrets and phone file (mcp-host.spec.ts reads the token).
const mcpEnv = {
  ASHIATO_MCP_PORT: String(MCP_PORT),
  ASHIATO_MCP_HOST_PORT: String(MCP_HOST_PORT),
  ASHIATO_MCP_TOKEN: "sr-harness-mcp-token",
  ASHIATO_MCP_SIGNIN_CODE: "sr-harness-signin-code",
  ASHIATO_MCP_ENROL_CODE: "sr-harness-enrol-code",
  ASHIATO_MCP_IDLE_MS: "60000",
  ASHIATO_MCP_PHONE_FILE: join(tmpdir(), `ashiato-sr-harness-phone-${MCP_PORT}.jsonl`),
};

export default defineConfig({
  testDir: ".",
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  fullyParallel: true,
  reporter: process.env.CI ? "github" : "list",
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: `pnpm exec vite fixtures --port ${FIXTURE_PORT} --strictPort`,
      cwd: "..",
      url: `http://localhost:${FIXTURE_PORT}/index.html`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `pnpm --dir ../../examples/grocery exec vite --port ${GROCERY_PORT} --strictPort`,
      cwd: "..",
      url: `http://localhost:${GROCERY_PORT}`,
      reuseExistingServer: !process.env.CI,
      env: { ASHIATO_GROCERY_ENROL_CODE: process.env.ASHIATO_GROCERY_ENROL_CODE ?? "test-enrol-code" },
    },
    {
      command: "pnpm --dir ../../examples/mcp-server exec vite --port " + MCP_PORT + " --strictPort",
      cwd: "..",
      url: `http://localhost:${MCP_PORT}/`,
      reuseExistingServer: !process.env.CI,
      env: mcpEnv,
    },
    {
      command: "pnpm --dir ../../examples/mcp-server exec vite --config e2e/host/vite.config.ts",
      cwd: "..",
      url: `http://localhost:${MCP_HOST_PORT}/`,
      reuseExistingServer: !process.env.CI,
      env: mcpEnv,
    },
  ],
});
