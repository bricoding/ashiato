import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import * as core from "../src/index.js";

test("exports the package's version (scripts/sync-version.ts keeps them equal)", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  expect(core.VERSION).toBe(pkg.version);
});
