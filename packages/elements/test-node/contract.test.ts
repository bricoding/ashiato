// Contract tests: the manifest, the DTCG source, the compiled CSS and the element code stay in step.
// Runs in Node (the "node" Vitest project), because it reads files.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { build, CONFIG, ROOT } from "../../../scripts/build-tokens.ts";

const PKG = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(PKG, p), "utf8");

interface ManifestToken {
  name: string;
  cssVar: string;
  $type: string;
  meaning: string;
  default: string;
}

interface ManifestElement {
  tag: string;
  status: "available" | "on-hold" | "planned";
  dom: "light" | "shadow";
  states: string[];
  parts: string[];
  attributes?: string[];
}

const manifest = (): { tokens: ManifestToken[]; elements: ManifestElement[] } =>
  JSON.parse(read("ashiato.manifest.json"));

const SOURCES = readdirSync(join(PKG, "src"))
  .filter((f) => f.endsWith(".ts"))
  .map((f) => ({ file: f, text: read(`src/${f}`) }));

/** Every `var(--ashi-name[, fallback])` in `text`, with the fallback read up to the matching `)`. */
export function ashiVars(text: string): { name: string; fallback: string | null }[] {
  const out: { name: string; fallback: string | null }[] = [];

  for (const m of text.matchAll(/var\(\s*--ashi-([a-z0-9-]+)\s*(,|\))/g)) {
    if (m[2] === ")") {
      out.push({ name: m[1]!, fallback: null });
      continue;
    }

    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;

    for (; i < text.length && depth; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") depth--;
    }

    out.push({
      name: m[1]!,
      fallback: text
        .slice(start, i - 1)
        .trim()
        .replace(/\s+/g, " "),
    });
  }

  return out;
}

/** Every literal `part` name set in `text`: `part="a b"` in markup, `.part.add("a")` or `part = "a"` in code. */
export function partNames(text: string): string[] {
  const names: string[] = [];

  for (const m of text.matchAll(/\bpart\s*=\s*["'`]([^"'`$]*)["'`]/g))
    names.push(...m[1]!.split(/\s+/).filter(Boolean));

  // A part built per record, `change-${slug}`, is listed in the manifest as `change-<action>`.
  for (const m of text.matchAll(/\.part\.(?:add|toggle)\(\s*["'`]([^"'`]+)["'`]/g))
    names.push(m[1]!.replace("${slug}", "<action>"));

  return names;
}

/** Tag → source file, from the `registry.define("ashi-x", Class)` calls in index.ts and on-hold.ts. */
function definedElements(): Map<string, { file: string; text: string }> {
  const index = read("src/index.ts") + read("src/on-hold.ts");
  const map = new Map<string, { file: string; text: string }>();

  for (const [, tag, cls] of index.matchAll(/define\(\s*"(ashi-[a-z-]+)"\s*,\s*(\w+)\s*\)/g)) {
    const src = SOURCES.find((s) => new RegExp(`export class ${cls}\\b`).test(s.text));

    if (!src) throw new Error(`no source file exports class ${cls}`);
    map.set(tag!, src);
  }

  return map;
}

describe("tokens", () => {
  it("every var(--ashi-*) in src names a manifest token, with a fallback equal to its default", () => {
    const tokens = new Map(manifest().tokens.map((t) => [t.cssVar, t]));
    const uses = SOURCES.flatMap((s) => ashiVars(s.text).map((u) => ({ ...u, file: s.file })));
    expect(uses.length).toBeGreaterThan(0);

    for (const u of uses) {
      const t = tokens.get(`--ashi-${u.name}`);
      expect(t, `${u.file}: --ashi-${u.name} is not a contract token`).toBeDefined();
      expect(u.fallback, `${u.file}: --ashi-${u.name} has no fallback`).not.toBeNull();
      expect(u.fallback, `${u.file}: --ashi-${u.name} fallback`).toBe(t!.default);
    }
  });

  it("the manifest lists the 21 contract tokens", () => {
    expect(
      manifest()
        .tokens.map((t) => t.cssVar)
        .sort(),
    ).toEqual(
      [
        "agent-ink",
        "agent-wash",
        "border",
        "flag-ink",
        "flag-wash",
        "focus",
        "font",
        "font-mono",
        "gate-ink",
        "muted",
        "on-ink",
        "panel-agent-wash",
        "panel-border",
        "panel-flag-wash",
        "panel-muted",
        "panel-surface",
        "panel-text",
        "radius",
        "surface",
        "text",
        "trail-ink",
      ].map((n) => `--ashi-${n}`),
    );
  });

  it("theme files set only --ashi-* contract tokens (a brand switch changes tokens only)", () => {
    const known = new Set(manifest().tokens.map((t) => t.cssVar));
    const themes = [...build().entries()].filter(([p]) => p.startsWith(`${CONFIG.themes.out}/`));
    expect(themes.length).toBeGreaterThanOrEqual(2);
    // Brand themes are example data: they live with the example, not in the package.
    expect(CONFIG.themes.src.startsWith(CONFIG.pkg)).toBe(false);
    expect(themes.every(([p]) => !p.startsWith(CONFIG.pkg))).toBe(true);

    for (const [path, css] of themes) {
      const decls = [...css.matchAll(/([^\s{};]+)\s*:\s*[^;{}]+;/g)].map((m) => m[1]!);
      expect(decls.length, path).toBeGreaterThan(0);

      for (const d of decls) expect(known.has(d), `${path} sets ${d}`).toBe(true);
    }
  });

  it("ashiVars reads nested fallbacks", () => {
    expect(ashiVars("a { b: var(--ashi-x, calc(1px * 2)); c: var(--ashi-y) }")).toEqual([
      { name: "x", fallback: "calc(1px * 2)" },
      { name: "y", fallback: null },
    ]);
  });
});

describe("states", () => {
  it("every package element is in the manifest as shipped, and every shipped one is defined", () => {
    const defined = definedElements();
    expect(defined.size).toBeGreaterThan(0);

    const shipped = manifest()
      .elements.filter((e) => e.status !== "planned")
      .map((e) => e.tag);

    expect([...defined.keys()].sort()).toEqual(shipped.sort());
  });

  it("the elements marked on-hold are the ones on-hold.ts defines", () => {
    const defined = [...read("src/on-hold.ts").matchAll(/define\(\s*"(ashi-[a-z-]+)"/g)].map((m) => m[1]!);
    expect(defined.length).toBeGreaterThan(0);

    const onHold = manifest()
      .elements.filter((e) => e.status === "on-hold")
      .map((e) => e.tag);

    expect(onHold.sort()).toEqual(defined.sort());
  });

  it("states set by each element equal its manifest states", () => {
    const byTag = new Map(manifest().elements.map((e) => [e.tag, e]));

    for (const [tag, { file, text }] of definedElements()) {
      const calls = [...text.matchAll(/\bsetState\(/g)].length;
      const names = [...text.matchAll(/\bsetState\([^,]+,[^,]+,\s*"([a-z-]+)"/g)].map((m) => m[1]!);
      expect(names.length, `${file}: every setState call must pass a literal state name`).toBe(calls);
      expect([...new Set(names)].sort(), `${tag} states`).toEqual([...byTag.get(tag)!.states].sort());
    }
  });

  it("MARK_STATES equals the manifest's ashi-mark states", () => {
    const m = read("src/mark.ts").match(/MARK_STATES\s*=\s*\[([^\]]*)\]/);
    expect(m).not.toBeNull();
    const names = [...m![1]!.matchAll(/"([a-z-]+)"/g)].map((x) => x[1]);
    expect(names).toEqual(manifest().elements.find((e) => e.tag === "ashi-mark")!.states);
  });
});

describe("attributes", () => {
  it("each element's observedAttributes equal its manifest attributes", () => {
    const byTag = new Map(manifest().elements.map((e) => [e.tag, e]));

    for (const [tag, { file, text }] of definedElements()) {
      const m = text.match(/static observedAttributes\s*=\s*\[([^\]]*)\]/);
      expect(m, `${file}: observedAttributes`).not.toBeNull();
      const names = [...m![1]!.matchAll(/"([a-z-]+)"/g)].map((x) => x[1]!);
      expect([...names].sort(), `${tag} attributes`).toEqual([...(byTag.get(tag)!.attributes ?? [])].sort());
    }
  });
});

describe("parts", () => {
  it("light-DOM elements have no shadow root and no parts; shadow-DOM elements use exactly their manifest parts", () => {
    const byTag = new Map(manifest().elements.map((e) => [e.tag, e]));
    const defined = definedElements();
    expect(defined.size).toBeGreaterThan(0);

    for (const [tag, { file, text }] of defined) {
      const entry = byTag.get(tag)!;
      const shadow = /\battachShadow\(/.test(text);
      expect(shadow, `${file}: manifest says ${entry.dom} DOM`).toBe(entry.dom === "shadow");
      const used = [...new Set(partNames(text))].sort();

      if (entry.dom === "light") expect(used, `${file}: light-DOM elements expose no parts`).toEqual([]);
      else expect(used, `${tag} parts`).toEqual([...entry.parts].sort());
    }
  });

  it("partNames finds parts in markup and code", () => {
    expect(
      partNames(
        `<div part="panel"><li part="item item-flagged">; el.part.add("action"); x.part = 'header'; el.part.toggle(\`change-\${slug}\`, on)`,
      ).sort(),
    ).toEqual(["action", "change-<action>", "header", "item", "item-flagged", "panel"]);
  });
});

describe("generated files", () => {
  it("a fresh build equals the committed files", () => {
    const out = build();
    expect(out.size).toBeGreaterThan(0);

    for (const [path, content] of out) {
      expect(existsSync(join(ROOT, path)), `${path} is not committed; run pnpm build:tokens`).toBe(true);
      expect(readFileSync(join(ROOT, path), "utf8"), `${path} is stale; run pnpm build:tokens`).toBe(content);
    }
  });
});

describe("contrast (WCAG 2.2 AA)", () => {
  const hexes = (file: string) => {
    // SAFETY: both files are DTCG colour groups with a `hex` on every token; the dark test below checks the set.
    const { ashi } = JSON.parse(read(file)) as { ashi: Record<string, { $value: { hex: string } }> };

    return (name: string) => ashi[name]!.$value.hex;
  };

  const light = hexes("tokens/ashiato.tokens.json");
  const dark = hexes("tokens/ashiato.dark.tokens.json");

  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;

      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });

    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };

  const ratio = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);

    return (hi! + 0.05) / (lo! + 0.05);
  };

  type Pair = [fg: string, bg: string, min: number];

  // The page tokens: the only ones that change on a dark store.
  const DARK_TOKENS = new Set(["surface", "text", "muted", "border", "agent-wash", "flag-wash"]);

  // The panels' ground is the same on a light and a dark store (the panel- tokens are only in the light file).
  const PANEL: Pair[] = [
    ["panel-text", "panel-surface", 4.5],
    ["panel-muted", "panel-surface", 4.5],
    ["agent-ink", "panel-surface", 4.5],
    ["flag-ink", "panel-surface", 4.5],
    ["gate-ink", "panel-surface", 4.5],
    ["panel-text", "panel-flag-wash", 4.5],
    ["flag-ink", "panel-flag-wash", 4.5],
    ["panel-muted", "panel-flag-wash", 4.5],
    ["panel-text", "panel-agent-wash", 4.5],
    ["agent-ink", "panel-agent-wash", 4.5],
    ["on-ink", "agent-ink", 4.5],
    ["on-ink", "flag-ink", 4.5],
    ["on-ink", "gate-ink", 4.5],
    ["focus", "panel-surface", 4.5],
    // Non-text: the trail line and lookup dots.
    ["trail-ink", "panel-surface", 3],
  ];

  for (const [fg, bg, min] of PANEL) {
    it(`panels: ${fg} on ${bg} is at least ${min}:1`, () => {
      expect(ratio(light(fg), light(bg))).toBeGreaterThanOrEqual(min);
    });
  }

  // ashi-mark draws on the store's own page: stripes and the kept tag need 3:1 and 4.5:1; text on a wash 4.5:1.
  const PAGE: Pair[] = [
    ["agent-ink", "surface", 3],
    ["agent-ink", "agent-wash", 3],
    ["flag-ink", "surface", 3],
    ["flag-ink", "flag-wash", 3],
    ["text", "agent-wash", 4.5],
    ["text", "flag-wash", 4.5],
    ["muted", "surface", 4.5],
  ];

  for (const [theme, page] of [
    ["light store", light],
    ["dark store", (n: string) => (DARK_TOKENS.has(n) ? dark(n) : light(n))],
  ] as const) {
    for (const [fg, bg, min] of PAGE) {
      it(`${theme}: ${fg} on ${bg} is at least ${min}:1`, () => {
        expect(ratio(page(fg), page(bg))).toBeGreaterThanOrEqual(min);
      });
    }
  }

  // The example brands draw the panels on their own page colours (light store, dark store), so the
  // panel pairs must hold under each brand and scheme too.
  for (const brand of ["fresh", "northwind"]) {
    const file = (f: string) => {
      // SAFETY: the brand files are DTCG colour groups with a `hex` on every colour token.
      const { ashi } = JSON.parse(readFileSync(join(PKG, "../../examples/grocery/tokens", f), "utf8")) as {
        ashi: Record<string, { $value: { hex: string } }>;
      };

      return (n: string) => ashi[n]?.$value.hex;
    };

    const bl = file(`${brand}.tokens.json`);
    const bd = file(`${brand}.dark.tokens.json`);

    for (const [scheme, get] of [
      ["light", (n: string) => bl(n)],
      ["dark", (n: string) => bd(n) ?? bl(n)],
    ] as const) {
      for (const [fg, bg, min] of PANEL) {
        it(`${brand} ${scheme}: ${fg} on ${bg} is at least ${min}:1`, () => {
          expect(ratio(get(fg)!, get(bg)!)).toBeGreaterThanOrEqual(min);
        });
      }
    }
  }

  it("the dark file holds exactly the page tokens, so the inks and the panels are the same on both stores", () => {
    const { ashi } = JSON.parse(read("tokens/ashiato.dark.tokens.json"));
    expect(Object.keys(ashi).sort()).toEqual([...DARK_TOKENS].sort());

    const colours = manifest()
      .tokens.filter((t) => t.$type === "color")
      .map((t) => t.name);

    for (const n of DARK_TOKENS) expect(colours, n).toContain(n);
  });
});
