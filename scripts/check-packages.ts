// Builds the three publishable packages, packs each with pnpm (which applies `publishConfig`), then runs
// publint and attw on the tarball and lists what `npm pack` would ship. Ends with the install smoke test.
// Run with `pnpm check:packages` (Node strips the types).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = ["core", "elements", "webmcp"];

function run(cmd: string, args: string[], cwd = ROOT): void {
  console.log(`\n$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
}

run("pnpm", ["build"]);

const out = mkdtempSync(join(tmpdir(), "ashiato-pack-"));

try {
  for (const name of PACKAGES) {
    const dir = join(ROOT, "packages", name);
    const before = new Set(readdirSync(out));

    run("pnpm", ["pack", "--pack-destination", out], dir);

    const tarball = join(
      out,
      readdirSync(out).find((f) => !before.has(f))!,
    );

    run("pnpm", ["exec", "publint", tarball]);
    // attw can't resolve a CSS file; the smoke test checks `tokens.css` instead.
    run("pnpm", ["exec", "attw", tarball, "--profile", "esm-only", "--exclude-entrypoints", "./tokens.css"]);
    run("npm", ["pack", "--dry-run"], dir);
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}

run("node", ["scripts/smoke-pack.ts"]);
