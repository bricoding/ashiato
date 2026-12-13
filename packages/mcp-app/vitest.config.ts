import { defineConfig } from "vitest/config";

// Node tests: the proxy (no DOM) and the single-file build.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node", testTimeout: 30_000 },
});
