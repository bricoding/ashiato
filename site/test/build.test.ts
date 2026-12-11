// The built site carries the source docs' text, so it never forks them. Runs after `vitepress build`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, SITE } from "../scripts/copy.ts";

const DIST = join(SITE, ".vitepress/dist");

/** The text of a built page, with tags dropped and entities decoded. */
function pageText(page: string): string {
  const html = readFileSync(join(DIST, page), "utf8");
  const main = html.slice(html.indexOf("<main"), html.lastIndexOf("</main>"));

  return norm(
    main
      .replace(/<span class="line-number">[^<]*<\/span>/g, "")
      .replace(/<a [^>]*class="header-anchor"[^>]*>.*?<\/a>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&"),
  );
}

/** Blind to whitespace (tags become spaces, inline code does not) and to zero-width characters. */
const norm = (s: string) => s.replace(/[\s​‎‏]+/g, "");

/** The visible text of a Markdown line: no emphasis, code ticks, link targets or heading marks. */
const plain = (line: string) =>
  norm(
    line
      .replace(/^#+\s*/, "")
      .replace(/^\s*[-*]\s+/, "")
      .replace(/^\s*\d+\.\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/(^|\W)\*([^*]+)\*(?=\W|$)/g, "$1$2")
      .replace(/(^|\W)_([^_]+)_(?=\W|$)/g, "$1$2")
      .replace(/\\\|/g, "|"),
  );

/** Prose lines and table cells of a Markdown file, outside code fences and HTML comments. */
function sourceText(md: string): string[] {
  const out: string[] = [];
  let fence = false;

  for (const raw of md.split("\n")) {
    if (/^\s*```/.test(raw)) {
      fence = !fence;
      continue;
    }

    if (fence || /^\s*<!--/.test(raw) || /^\s*\|?\s*-{3}/.test(raw)) continue;
    const parts = raw.trim().startsWith("|") ? raw.split(/(?<!\\)\|/).slice(1, -1) : [raw];

    for (const p of parts) {
      const t = plain(p);

      if (t.length > 3) out.push(t);
    }
  }

  return out;
}

const cases = [
  { page: "reference/spec.html", source: "docs/SPEC.md" },
  { page: "reference/api.html", source: "docs/API.md" },
  { page: "reference/protocol.html", source: "docs/PROTOCOL.md" },
  { page: "without-a-page.html", source: "site/without-a-page.md" },
];

describe("built site", () => {
  it("was built", () => {
    for (const p of [
      "index.html",
      "getting-started.html",
      "without-a-page.html",
      "examples.html",
      ...cases.map((c) => c.page),
      "reference/contract.html",
    ]) {
      expect(existsSync(join(DIST, p)), p).toBe(true);
    }
  });

  for (const { page, source } of cases) {
    it(`${page} contains every line of ${source}, in order`, () => {
      const text = pageText(page);
      // A moving cursor: each line must appear after the one before, so a short cell can't match elsewhere.
      let at = 0;
      const missing: string[] = [];

      for (const line of sourceText(readFileSync(join(ROOT, source), "utf8"))) {
        const i = text.indexOf(line, at);

        if (i < 0) missing.push(line);
        else at = i + line.length;
      }

      expect(missing).toEqual([]);
    });
  }

  it("the contract page lists every manifest token, and each element's states and parts in its own row", () => {
    const html = readFileSync(join(DIST, "reference/contract.html"), "utf8");

    const cellText = (s: string) =>
      s
        .replace(/<[^>]+>/g, "")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .trim();

    /** Each table row's cells, by the text of its first cell. */
    const rows = new Map(
      [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => {
        const cells = [...m[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => cellText(c[1]!));

        return [cells[0] ?? "", cells] as const;
      }),
    );

    const m = JSON.parse(readFileSync(join(ROOT, "packages/elements/ashiato.manifest.json"), "utf8")) as {
      tokens: { cssVar: string; default: string }[];
      elements: { tag: string; states: string[]; parts: string[] }[];
    };

    for (const t of m.tokens) expect(rows.get(t.cssVar)?.[2], t.cssVar).toBe(t.default);
    const list = (cell: string | undefined) => (cell === "none" ? [] : (cell ?? "").split(", "));

    for (const e of m.elements) {
      const row = rows.get(e.tag);
      expect(row, e.tag).toBeDefined();
      expect(list(row![3]), `${e.tag} states`).toEqual(e.states);
      expect(list(row![4]), `${e.tag} parts`).toEqual(e.parts);
    }
  });

  it("the nav reaches the demo and the Storybook as plain files, and the sidebar the out-of-sight guide and the protocol", () => {
    const html = readFileSync(join(DIST, "index.html"), "utf8");
    const links = [...html.matchAll(/<a ([^>]*)>/g)].map((m) => m[1]!);
    const hrefs = new Set(links.map((a) => /href="([^"]+)"/.exec(a)?.[1]));

    for (const h of [
      "/ashiato/getting-started",
      "/ashiato/demo/",
      "/ashiato/examples",
      "/ashiato/reference/api",
      "/ashiato/storybook/",
      "https://github.com/bricoding/ashiato",
    ])
      expect(hrefs, h).toContain(h);

    // The home page has no sidebar; a guide page does.
    const guide = readFileSync(join(DIST, "getting-started.html"), "utf8");

    for (const h of ["/ashiato/without-a-page", "/ashiato/reference/protocol"])
      expect(guide, h).toContain(`href="${h}"`);

    // A VitePress route would be taken over by the client router; the demo and Storybook are static files.
    for (const h of ["/ashiato/demo/", "/ashiato/storybook/"])
      expect(
        links.find((a) => a.includes(`href="${h}"`)),
        h,
      ).toContain('target="_self"');
  });

  it("serves the recorded demo video, and the home page plays it from under the site's base", () => {
    expect(existsSync(join(DIST, "demo.webm"))).toBe(true);
    expect(readFileSync(join(DIST, "index.html"), "utf8")).toContain('src="/ashiato/demo.webm"');
  });

  it("builds the static CRM demo into /demo/, with its assets under the site's base and no confirm step", () => {
    const html = readFileSync(join(DIST, "demo/index.html"), "utf8");
    expect(html).toContain("/ashiato/demo/assets/");
    const js = readdirSync(join(DIST, "demo/assets")).filter((f) => f.endsWith(".js"));
    expect(js.length).toBeGreaterThan(0);
    const code = js.map((f) => readFileSync(join(DIST, "demo/assets", f), "utf8")).join("\n");
    expect(code).not.toContain("ashi-confirm");
    expect(html).toContain("Storybook CRM");
    expect(html).toContain("Run the agent");
    expect(html).toContain("mode-without");
  });

  it("every link to the demo opts out of the docs router, so it loads the static page", () => {
    const pages = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? e.name === "demo" || e.name === "storybook" || e.name === "assets"
            ? []
            : pages(join(dir, e.name))
          : e.name.endsWith(".html")
            ? [join(dir, e.name)]
            : [],
      );

    for (const file of pages(DIST))
      for (const [tag] of readFileSync(file, "utf8").matchAll(/<a [^>]*href="\/ashiato\/demo\/?"[^>]*>/g))
        expect(tag, file).toContain('target="_self"');
  });

  it("links to each example's dev server and to the Storybook built into the site", () => {
    const html = readFileSync(join(DIST, "examples.html"), "utf8");
    const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]!);

    // Default dev ports: grocery runs on Vite's default, React and Vue set theirs in vite.config.ts.
    for (const h of [
      "http://localhost:5173/",
      "http://localhost:4186/",
      "http://localhost:4187/",
      "/ashiato/storybook/",
      "/ashiato/demo/",
    ])
      expect(hrefs, h).toContain(h);

    for (const [dir, port] of [
      ["react", 4186],
      ["vue", 4187],
    ] as const) {
      expect(readFileSync(join(ROOT, `examples/${dir}/vite.config.ts`), "utf8"), dir).toContain(`?? ${port})`);
    }

    expect(readFileSync(join(ROOT, "examples/grocery/vite.config.ts"), "utf8")).not.toMatch(/\bport\s*:/);
    expect(existsSync(join(DIST, "storybook/index.html")), "Storybook in the built site").toBe(true);
  });
});
