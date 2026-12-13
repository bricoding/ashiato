import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "browser",
          include: ["test/**/*.test.ts"],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
      // Contract checks that read files (manifest, DTCG source, compiled CSS, element sources).
      { test: { name: "node", include: ["test-node/**/*.test.ts"], environment: "node" } },
    ],
  },
});
