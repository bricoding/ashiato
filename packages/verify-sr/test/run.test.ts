import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { GUIDEPUP_VERSION, assertGuidepupVersion } from "../src/run.js";

// The speech tap uses Guidepup's internal NVDAClient, so it refuses any version but the pinned one.
describe("assertGuidepupVersion", () => {
  test("the pinned version is the one package.json installs", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      devDependencies: Record<string, string>;
    };

    expect(pkg.devDependencies["@guidepup/guidepup"]).toBe(GUIDEPUP_VERSION);
  });
  test("accepts the pinned version", () => {
    expect(() => assertGuidepupVersion(GUIDEPUP_VERSION)).not.toThrow();
  });
  test("refuses any other, naming both versions", () => {
    expect(() => assertGuidepupVersion("0.41.0")).toThrow(/0\.41\.0.*0\.40\.0|0\.40\.0.*0\.41\.0/);
    expect(() => assertGuidepupVersion("0.40.1")).toThrow(/pinned/);
  });
});
