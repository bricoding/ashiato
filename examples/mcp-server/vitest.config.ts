import { defineConfig } from "vitest/config";

// Node tests of the server (MCP, site routes, passkey gate). The browser run is in e2e/ (Playwright).
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node", testTimeout: 30_000 },
});
