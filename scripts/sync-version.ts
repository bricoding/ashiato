// Copies @ashiato/core's package version into its exported `VERSION`, so the two never drift.
// Runs after `changeset version` in `pnpm version-packages`; packages/core/test/smoke.test.ts fails if they differ.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const core = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "core");
const { version } = JSON.parse(readFileSync(join(core, "package.json"), "utf8")) as { version: string };
const file = join(core, "src", "index.ts");
const source = readFileSync(file, "utf8");
const line = /^export const VERSION = ".*";$/m;

if (!line.test(source)) throw new Error(`No VERSION line in ${file}`);

writeFileSync(file, source.replace(line, `export const VERSION = "${version}";`));

console.log(`@ashiato/core VERSION = ${version}`);
