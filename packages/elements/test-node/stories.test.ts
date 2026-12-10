// Storybook contract: every manifest state has a story, stories reach states through a real Ledger
// (never by setting state attributes), and the preview offers both brands and both colour schemes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PKG = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(PKG, p), "utf8");

const STORIES = existsSync(join(PKG, "stories"))
  ? readdirSync(join(PKG, "stories"))
      .filter((f) => f.endsWith(".ts"))
      .map((f) => ({ file: f, text: read(`stories/${f}`) }))
  : [];

const manifest = () =>
  JSON.parse(read("ashiato.manifest.json")) as { elements: { tag: string; status: string; states: string[] }[] };

/** The states each story file says its stories show: `state: "<name>"` in a story's parameters. */
const shown = (text: string) => [...text.matchAll(/\bstate:\s*"([a-z-]+)"/g)].map((m) => m[1]!);

describe("stories", () => {
  it("has one story file per shipped element", () => {
    for (const el of manifest().elements.filter((e) => e.status !== "planned")) {
      expect(
        STORIES.map((s) => s.file),
        el.tag,
      ).toContain(`${el.tag}.stories.ts`);
    }
  });

  it("has a story for every manifest state, in that element's story file", () => {
    for (const el of manifest().elements) {
      const file = STORIES.find((s) => s.file === `${el.tag}.stories.ts`);

      for (const state of el.states) expect(file && shown(file.text), `${el.tag}: ${state}`).toContain(state);
    }
  });

  it("never sets state attributes or custom states directly", () => {
    expect(STORIES.length).toBeGreaterThan(0);

    for (const { file, text } of STORIES) {
      expect(text, file).not.toContain("data-state-");
      expect(text, file).not.toContain("states.add");
      expect(text, file).not.toContain("setState");
    }
  });

  it("builds story state from a real Ledger", () => {
    const helper = STORIES.find((s) => s.file === "ledger.ts");
    expect(helper?.text).toMatch(/new Ledger\(/);

    for (const { file, text } of STORIES.filter((s) => s.file.endsWith(".stories.ts")))
      expect(text, file).toMatch(/from "\.\/ledger\.js"/);
  });

  it("offers both brand themes, both colour schemes and reduced motion in the toolbar", () => {
    const preview = read(".storybook/preview.ts");

    for (const s of ["brand-fresh", "brand-northwind", '"light"', '"dark"', "reduced"]) expect(preview, s).toContain(s);
    expect(preview).toContain("globalTypes");
  });
});
