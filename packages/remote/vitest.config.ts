import { defineConfig } from "vitest/config";

// Node tests of the server handler and the client proxy. The fixture page's browser test is in e2e/ (Playwright).
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
