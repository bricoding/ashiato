// Node only: builds the review panel into one self-contained HTML file (D35). The script, the
// element styles (constructed in the bundle) and the `--ashi-*` token defaults are inlined, so the
// view needs no network at all under the MCP Apps default CSP (`connect-src 'none'`, no external
// script or style sources).
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ViewConfig } from "./view.js";

export type { ViewConfig };

const HERE = dirname(fileURLToPath(import.meta.url));
let script: Promise<string> | undefined;

/** The view's bundled script (an IIFE), built once per process with Vite. */
export function viewScript(): Promise<string> {
  script ??= (async () => {
    const { build } = await import("vite");

    const out = await build({
      configFile: false,
      logLevel: "silent",
      root: join(HERE, ".."),
      build: {
        write: false,
        minify: true,
        target: "es2022",
        lib: { entry: join(HERE, "view.ts"), formats: ["iife"], name: "AshiatoReview", fileName: () => "view.js" },
      },
    });

    const outputs = Array.isArray(out) ? out : [out];

    for (const o of outputs) {
      for (const chunk of (o as { output: { type: string; code?: string }[] }).output)
        if (chunk.type === "chunk" && chunk.code) return chunk.code;
    }

    throw new Error("The review view built no script.");
  })();
  script.catch(() => {
    script = undefined;
  });

  return script;
}

/** Safe inside a `<script>` or `<style>` element: no closing tag or comment opener can end it early. */
const inline = (s: string) => {
  // `<\/` reads the same in JS strings, templates and regexes, and in CSS.
  const out = s.replace(/<\/(script|style)/gi, "<\\/$1");

  if (/<!--|<script/i.test(out))
    throw new Error("Inlined code holds <!-- or <script, which could change how the page parses.");

  return out;
};

const jsonInScript = (v: unknown) =>
  JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The panel as one HTML document, for the `ui://ashiato/review` resource. */
export async function reviewHtml(config: ViewConfig, opts: { title?: string } = {}): Promise<string> {
  const require = createRequire(import.meta.url);
  const tokens = await readFile(require.resolve("@ashiato/elements/tokens.css"), "utf8");
  const js = await viewScript();

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${attr(opts.title ?? `Changes on ${config.siteName}`)}</title>
<style>${inline(tokens)}
html { color-scheme: light dark; background: transparent; }
body { margin: 0; padding: 8px; background: transparent; }</style>
<script type="application/json" id="ashi-config">${jsonInScript(config)}</script>
</head>
<body>
<ashi-review heading-level="2"></ashi-review>
<script>${inline(js)}</script>
</body>
</html>
`;
}
