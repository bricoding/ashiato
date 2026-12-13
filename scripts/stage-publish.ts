// Stages @ashiato/core, elements and webmcp on npm with `npm stage publish`. A staged version stays hidden until the
// owner approves it on npmjs.com (or with `npm stage approve`), which asks for their two-factor code.
// Each package is packed with pnpm first, so `workspace:` ranges and `publishConfig` are applied, and is then staged
// from the unpacked folder: `npm stage publish` packs the folder it runs in and doesn't know about pnpm workspaces.
// A version already on npm is skipped. Needs npm 11.15 or newer and built packages (`pnpm release` builds first).
// Usage: node scripts/stage-publish.ts [--dry-run]
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = ["core", "elements", "webmcp"];
const dryRun = process.argv.includes("--dry-run");

function onNpm(name: string, version: string): boolean {
  const view = spawnSync("npm", ["view", `${name}@${version}`, "version"], { encoding: "utf8" });
  return view.status === 0 && view.stdout.trim() === version;
}

const work = mkdtempSync(join(tmpdir(), "ashiato-stage-"));
try {
  for (const dir of PACKAGES) {
    const source = join(ROOT, "packages", dir);
    const { name, version } = JSON.parse(readFileSync(join(source, "package.json"), "utf8")) as {
      name: string;
      version: string;
    };
    if (onNpm(name, version)) {
      console.log(`${name}@${version} is already on npm: skipped`);
      continue;
    }

    const out = join(work, dir);
    mkdirSync(out);
    execFileSync("pnpm", ["pack", "--pack-destination", out], { cwd: source, stdio: ["ignore", "ignore", "inherit"] });
    const tarball = readdirSync(out).find((file) => file.endsWith(".tgz"));
    if (!tarball) throw new Error(`pnpm pack made no tarball for ${name}`);
    execFileSync("tar", ["xzf", tarball], { cwd: out });

    // --ignore-scripts: the folder holds the packed files only, with no dev dependencies to build with.
    const args = ["stage", "publish", "--ignore-scripts", ...(dryRun ? ["--dry-run"] : [])];
    execFileSync("npm", args, { cwd: join(out, "package"), stdio: "inherit" });
    console.log(`${name}@${version} ${dryRun ? "would be staged (dry run)" : "staged: approve it on npmjs.com"}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
