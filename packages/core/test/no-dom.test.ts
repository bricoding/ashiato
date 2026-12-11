import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("core source never touches the DOM or Node built-ins", () => {
  const dir = join(import.meta.dirname, "../src");

  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), "utf8");
    expect(text, f).not.toMatch(/\b(document|window|HTMLElement|navigator)\b|from ["']node:/);
  }
});
