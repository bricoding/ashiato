// Install smoke test: packs @ashiato/core, elements and webmcp with pnpm (so `publishConfig` and
// `workspace:^` are applied), installs the tarballs into a blank project with npm, then checks that
// Node can import core and webmcp, that TypeScript 5 type-checks a consumer under "bundler" and
// "node16" resolution with `skipLibCheck: false`, that each jsx types entry checks strictly in a project
// that has only its framework (React only, Vue only, both), and that `tokens.css` resolves. Run with `node scripts/smoke-pack.ts`.
// Assumes the packages are built (`pnpm build`); `pnpm check:packages` does that first.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = ["core", "elements", "webmcp"];
const work = mkdtempSync(join(tmpdir(), "ashiato-smoke-"));

function run(cmd: string, args: string[], cwd: string): string {
  console.log(`$ ${cmd} ${args.join(" ")}`);

  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

try {
  const tarballs = join(work, "tarballs");
  const project = join(work, "project");
  mkdirSync(tarballs);
  mkdirSync(project);

  for (const name of PACKAGES) run("pnpm", ["pack", "--pack-destination", tarballs], join(ROOT, "packages", name));

  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  run(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      ...readdirSync(tarballs).map((f) => join(tarballs, f)),
      "typescript@5",
      "@types/node@20",
    ],
    project,
  );

  writeFileSync(
    join(project, "run.mjs"),
    `import { Ledger, VERSION } from "@ashiato/core";
import { webmcp } from "@ashiato/webmcp";
if (typeof Ledger !== "function") throw new Error("core: Ledger missing");
if (typeof VERSION !== "string") throw new Error("core: VERSION missing");
if (typeof webmcp !== "function") throw new Error("webmcp: webmcp missing");
const ledger = new Ledger();
if (typeof ledger.toAgentText !== "function") throw new Error("core: toAgentText missing");
console.log("node import ok");
`,
  );
  console.log(run("node", ["run.mjs"], project));

  writeFileSync(
    join(project, "consumer.ts"),
    `import { Ledger } from "@ashiato/core";
import { webmcp } from "@ashiato/webmcp";
import { connect, AshiReview } from "@ashiato/elements";

const ledger = new Ledger();
webmcp(ledger);
connect(ledger);
export { AshiReview };
`,
  );

  for (const moduleResolution of ["bundler", "node16"]) {
    const module = moduleResolution === "bundler" ? "esnext" : "node16";

    writeFileSync(
      join(project, `tsconfig.${moduleResolution}.json`),
      JSON.stringify({
        compilerOptions: {
          module,
          moduleResolution,
          target: "es2022",
          lib: ["es2023", "dom", "dom.iterable"],
          types: ["node"],
          strict: true,
          skipLibCheck: false,
          noEmit: true,
        },
        files: ["consumer.ts"],
      }),
    );
    console.log(run("npx", ["tsc", "-p", `tsconfig.${moduleResolution}.json`], project));
    console.log(`tsc 5 ok (${moduleResolution})`);
  }

  // Each jsx entry in a project with only the framework it needs, checked with skipLibCheck: false.
  const frameworks: { name: string; deps: string[]; entry: string; file: string; code: string; jsx?: boolean }[] = [
    {
      name: "react",
      deps: ["@types/react@19"],
      entry: "@ashiato/elements/jsx/react",
      file: "app.tsx",
      jsx: true,
      code: `export const App = () => <ashi-review actions="undo" onashi-review-refused={(e) => e.detail.reason} />;\n`,
    },
    {
      name: "vue",
      deps: ["vue@3"],
      entry: "@ashiato/elements/jsx/vue",
      file: "app.ts",
      code: `import type { GlobalComponents } from "vue";\nexport type Review = GlobalComponents["ashi-review"];\n`,
    },
    {
      name: "both",
      deps: ["@types/react@19", "vue@3"],
      entry: "@ashiato/elements/jsx",
      file: "app.tsx",
      jsx: true,
      code: `import type { GlobalComponents } from "vue";\nexport type Review = GlobalComponents["ashi-review"];\nexport const App = () => <ashi-mark target="line-eggs">Eggs</ashi-mark>;\n`,
    },
  ];

  for (const fw of frameworks) {
    const dir = join(work, `jsx-${fw.name}`);
    mkdirSync(dir);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: `smoke-${fw.name}`, private: true, type: "module" }),
    );
    run(
      "npm",
      [
        "install",
        "--no-audit",
        "--no-fund",
        ...readdirSync(tarballs).map((f) => join(tarballs, f)),
        "typescript@5",
        ...fw.deps,
      ],
      dir,
    );
    writeFileSync(join(dir, fw.file), `import type {} from "${fw.entry}";\n${fw.code}`);
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          module: "esnext",
          moduleResolution: "bundler",
          target: "es2022",
          lib: ["es2023", "dom", "dom.iterable"],
          types: [],
          strict: true,
          skipLibCheck: false,
          noEmit: true,
          ...(fw.jsx && { jsx: "react-jsx" }),
        },
        files: [fw.file],
      }),
    );
    console.log(run("npx", ["tsc", "-p", "tsconfig.json"], dir));
    console.log(`tsc 5 ok (${fw.entry}, ${fw.deps.join(" + ")}, skipLibCheck: false)`);
  }

  writeFileSync(
    join(project, "css.mjs"),
    `import { existsSync } from "node:fs";
const path = import.meta.resolve("@ashiato/elements/tokens.css").replace("file://", "");
if (!existsSync(path)) throw new Error("tokens.css missing: " + path);
console.log("tokens.css ok " + path);
`,
  );
  console.log(run("node", ["css.mjs"], project));
} finally {
  rmSync(work, { recursive: true, force: true });
}
