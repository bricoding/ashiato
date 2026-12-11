import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

/**
 * Bundles Ashiato for the theme app extension: one minified IIFE from the workspace packages (none
 * are published yet), plus the token CSS. Both outputs are committed so the extension deploys from a
 * clean checkout. Run after any change to src/ or the packages.
 */
const here = import.meta.dirname;
const assets = join(here, "extensions/ashiato/assets");
const js = join(assets, "ashiato-shopify.js");

await build({
  entryPoints: [join(here, "src/main.ts")],
  outfile: js,
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2022",
  legalComments: "none",
});

copyFileSync(join(here, "../../packages/elements/dist-tokens/ashiato.css"), join(assets, "ashiato.css"));

const bytes = readFileSync(js);

console.log(`ashiato-shopify.js: ${bytes.length} bytes, ${gzipSync(bytes).length} gzip`);
