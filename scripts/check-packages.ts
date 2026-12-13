// Builds the three publishable packages, packs each with pnpm (which applies `publishConfig`), then runs
// publint and attw on the tarball and lists what `npm pack` would ship. Ends with the install smoke test.
// Run with `pnpm check:packages` (Node strips the types).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = ["core", "elements", "webmcp"];

function run(cmd: string, args: string[], cwd = ROOT): void {
  console.log(`\n$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
}

// A shipped skill must not name a private package: consumers can't install it.
function checkSkillsNamePublicOnly(): void {
  const names = (dirs: string[]) =>
    dirs.map(
      (d) =>
        JSON.parse(readFileSync(join(ROOT, "packages", d, "package.json"), "utf8")) as {
          name: string;
          private?: boolean;
        },
    );

  const private_ = names(readdirSync(join(ROOT, "packages")))
    .filter((p) => p.private)
    .map((p) => p.name);

  const bad: string[] = [];

  for (const name of PACKAGES) {
    const dir = join(ROOT, "packages", name, "skillex", "public");

    for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const text = readFileSync(join(dir, file), "utf8");

      for (const pkg of private_) if (text.includes(pkg)) bad.push(`${name}/skillex/public/${file} names ${pkg}`);
    }
  }

  if (bad.length > 0) throw new Error(`Shipped skills name private packages:\n${bad.join("\n")}`);
  console.log(`\nSkills name no private package (${private_.join(", ")})`);
}

checkSkillsNamePublicOnly();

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
