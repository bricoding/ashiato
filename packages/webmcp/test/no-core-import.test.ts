import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const core = join(import.meta.dirname, "../../core");

it("@ashiato/core never imports or depends on the WebMCP adapter", () => {
  for (const f of readdirSync(join(core, "src"))) {
    const text = readFileSync(join(core, "src", f), "utf8");
    expect(text, f).not.toMatch(/from\s+["'][^"']*webmcp[^"']*["']|import\(\s*["'][^"']*webmcp/);
    expect(text, f).not.toMatch(/\bmodelContext\b|\bregisterTool\b/);
  }

  const pkg = JSON.parse(readFileSync(join(core, "package.json"), "utf8")) as Record<
    string,
    Record<string, string> | undefined
  >;

  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    expect(Object.keys(pkg[field] ?? {}), field).not.toContain("@ashiato/webmcp");
  }
});

it("the adapter uses only frozen Ledger members", () => {
  const src = readFileSync(join(import.meta.dirname, "../src/index.ts"), "utf8");
  const used = new Set([...src.matchAll(/\bledger\.(\w+)/g)].map((m) => m[1]));

  // D9's list, plus the `active` listener (EventTarget, frozen) so a call never clears a target set after its own.
  const allowed = [
    "register",
    "record",
    "startBatch",
    "endBatch",
    "setActive",
    "batch",
    "toAgentText",
    "addEventListener",
    "removeEventListener",
  ];

  expect([...used].filter((m) => !allowed.includes(m!))).toEqual([]);
});
