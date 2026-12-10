/**
 * v2 test, run 7 (open item e): lets a real model drive Shopify's WebMCP tools on the Pawprints
 * store. Not in the default test run.
 *
 *   node agent-relay.ts [label]
 *
 * Opens Chrome on the store (fresh profile, WebMCP testing flag on, the cookies `run7.ts login`
 * saved) and serves on 127.0.0.1 (ASHIATO_SHOPIFY_RELAY_PORT, default 4340):
 *
 *   For the agent:   GET /tools               the page's tools, as `getTools()` lists them
 *                    POST /call {name, args}  `executeTool` in the page; the result as the agent gets it
 *   For the person:  GET /state               cart, records, panel text, announcements, page
 *                    POST /person/undo-all    clicks "Undo all" in the panel
 *                    POST /shot {name}        a screenshot
 *                    POST /stop               saves the log and closes Chrome
 *
 * The agent is told only about the first two. Every call is logged with what the page showed after
 * it. Output: docs/reviews/2026-12-04-v2-test/run7/<label>/ (log.json, PNGs).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

/** The store's address stays out of git: from the env, or from the git-ignored `.auth/store.txt`. */
const STORE = (
  process.env.ASHIATO_SHOPIFY_STORE ??
  (existsSync(join(import.meta.dirname, ".auth/store.txt"))
    ? readFileSync(join(import.meta.dirname, ".auth/store.txt"), "utf8")
    : "")
)
  .trim()
  .replace(/\/$/, "");

if (!STORE)
  throw new Error("Set ASHIATO_SHOPIFY_STORE, or put the store's https://….myshopify.com address in .auth/store.txt.");

/** What the logs say in place of the store's address. */
const STORE_LABEL = "https://<store>.myshopify.com";
const PORT = Number(process.env.ASHIATO_SHOPIFY_RELAY_PORT ?? 4340);
const here = import.meta.dirname;
const OUT = join(here, "../../docs/reviews/2026-12-04-v2-test/run7", process.argv[2] ?? "agent");

/** Cart tokens (`?key=`, `?cart=`) and the store's address stay out of every log line. */
const strip = (s: string) => s.replace(/\?(key|cart)=[^"\s,)\\]*/g, "").replaceAll(STORE, STORE_LABEL);

mkdirSync(OUT, { recursive: true });

const dir = mkdtempSync(join(tmpdir(), "ashiato-relay-"));

writeFileSync(
  join(dir, "Local State"),
  JSON.stringify({ browser: { enabled_labs_experiments: ["enable-webmcp-testing@1"] } }),
);

const context = await chromium.launchPersistentContext(dir, {
  channel: "chrome",
  headless: false,
  chromiumSandbox: true,
  viewport: { width: 1280, height: 900 },
});

await context.addCookies(JSON.parse(readFileSync(join(here, ".auth/storefront.json"), "utf8")));

await context.addInitScript(() => {
  const w = window as unknown as { __announced: string[] };
  w.__announced = JSON.parse(sessionStorage.getItem("relay:announced") ?? "[]");
  document.addEventListener("ashi-announce", (e) => {
    w.__announced.push(String((e as CustomEvent).detail));
    sessionStorage.setItem("relay:announced", JSON.stringify(w.__announced));
  });
});

const page = context.pages()[0] ?? (await context.newPage());

/** Results land here by call id, whatever page the call ends on. */
const results = new Map<number, string>();

await page.exposeBinding("__relayResult", (_src, id: number, text: string) => void results.set(id, text));

await page.goto(STORE);

if (new URL(page.url()).pathname.startsWith("/password"))
  throw new Error("The saved cookies no longer pass the storefront password. Run `node run7.ts login` again.");

/** Waits until Shopify's tools are registered and the bundle has wrapped them. */
async function ready() {
  for (let i = 0; i < 60; i++) {
    const ok = await page
      .evaluate(() => {
        const a = (globalThis as unknown as { ashiato?: { wrapped(): string[] } }).ashiato;

        return !!a && a.wrapped().length > 8;
      })
      .catch(() => false);

    if (ok) return;

    await page.waitForTimeout(250);
  }
}

await ready();

const started = Date.now();
const log: unknown[] = [];

const save = () =>
  writeFileSync(join(OUT, "log.json"), strip(JSON.stringify({ store: STORE_LABEL, started, events: log }, null, 1)));

const state = () =>
  page.evaluate(async () => {
    const a = (
      globalThis as unknown as {
        ashiato: {
          records(): { action: string; risk: string; status: string; summary: string; batch: string; flag?: unknown }[];
        };
      }
    ).ashiato;

    const cart = (await (await fetch("/cart.js")).json()) as { items: { title: string; quantity: number }[] };

    return {
      url: location.pathname,
      cart: cart.items.map((i) => `${i.title} × ${i.quantity}`),
      records: a.records().map((r) => ({
        action: r.action,
        risk: r.risk,
        status: r.status,
        summary: r.summary,
        run: r.batch.slice(0, 8),
        flag: r.flag ?? undefined,
      })),
      panel: document.querySelector("ashi-review")?.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      announced: [...(window as unknown as { __announced: string[] }).__announced],
    };
  });

let nextId = 0;
let shots = 0;

async function call(name: string, args: unknown): Promise<string> {
  const id = ++nextId;
  const t = Date.now();
  let movedAt = 0;

  const onNav = (f: import("@playwright/test").Frame) => {
    if (f === page.mainFrame() && !movedAt) movedAt = Date.now();
  };

  page.on("framenavigated", onNav);

  await page
    .evaluate(
      async ([id, name, args]) => {
        const mc = (
          document as unknown as {
            modelContext: {
              getTools(): Promise<{ name: string }[]>;
              executeTool(t: unknown, a: unknown): Promise<unknown>;
            };
          }
        ).modelContext;

        const send = (globalThis as unknown as { __relayResult(id: number, text: string): void }).__relayResult;
        const tool = (await mc.getTools()).find((x) => x.name === name);

        if (!tool)
          return send(
            id,
            JSON.stringify({ content: [{ type: "text", text: `No tool named ${name}.` }], isError: true }),
          );

        mc.executeTool(tool, args).then(
          (r) => send(id, typeof r === "string" ? r : JSON.stringify(r)),
          (e) =>
            send(
              id,
              JSON.stringify({ content: [{ type: "text", text: `The tool threw: ${String(e)}` }], isError: true }),
            ),
        );
      },
      [id, name, args] as const,
    )
    .catch(() => undefined);

  // A tool that moves the page may answer just before the move, or the move may take its answer with it.
  for (let i = 0; i < 300 && !results.has(id); i++) {
    if (movedAt && Date.now() - movedAt > 3000) break;

    await new Promise((r) => setTimeout(r, 100));
  }

  await page.waitForTimeout(1500);
  page.off("framenavigated", onNav);
  const nav = movedAt > 0;

  if (nav) {
    await page.waitForLoadState("load").catch(() => undefined);
    await ready();
  }

  await page.waitForTimeout(800);

  const text = strip(
    results.get(id) ??
      JSON.stringify({
        content: [{ type: "text", text: nav ? "The page moved before the tool answered." : "No answer within 30 s." }],
        isError: true,
      }),
  );

  results.delete(id);
  const after = await state().catch((e) => ({ error: String(e) }));
  log.push({ at: t - started, kind: "call", name, args, ms: Date.now() - t, result: text, moved: nav, after });
  await page.screenshot({ path: join(OUT, `${String(++shots).padStart(2, "0")}-${name}.png`) });
  save();

  return text;
}

const body = (req: import("node:http").IncomingMessage) =>
  new Promise<string>((r) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => r(s));
  });

/** One request at a time, in order: a real agent's calls on one page don't overlap here. */
let queue: Promise<unknown> = Promise.resolve();

const server = createServer((req, res) => {
  queue = queue.then(async () => {
    const send = (code: number, v: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(v, null, 1));
    };

    try {
      if (req.method === "GET" && req.url === "/tools") {
        const tools = await page.evaluate(async () =>
          (
            await (
              document as unknown as { modelContext: { getTools(): Promise<Record<string, unknown>[]> } }
            ).modelContext.getTools()
          ).map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: t.annotations,
          })),
        );

        log.push({ at: Date.now() - started, kind: "tools", count: tools.length });

        return send(200, tools);
      }

      if (req.method === "POST" && req.url === "/call") {
        const { name, args } = JSON.parse((await body(req)) || "{}") as { name?: string; args?: unknown };

        if (!name) return send(400, { error: 'Send {"name": ..., "args": {...}}' });

        // SAFETY: the result is the page's JSON text, or our own error JSON.
        return send(200, JSON.parse(await call(name, args ?? {})));
      }

      if (req.method === "GET" && req.url === "/state") return send(200, await state());

      if (req.method === "POST" && req.url === "/person/undo-all") {
        const review = page.locator("ashi-review");
        const all = review.getByRole("button", { name: /^Undo all/ }).first();
        await all.click();
        await page.waitForTimeout(2500);
        const after = await state();
        log.push({ at: Date.now() - started, kind: "person", action: "undo-all", after });
        await page.screenshot({ path: join(OUT, `${String(++shots).padStart(2, "0")}-person-undo-all.png`) });
        save();

        return send(200, after);
      }

      if (req.method === "POST" && req.url === "/shot") {
        const { name } = JSON.parse((await body(req)) || "{}") as { name?: string };
        const after = await state();
        log.push({ at: Date.now() - started, kind: "shot", name, after });
        await page.screenshot({ path: join(OUT, `${String(++shots).padStart(2, "0")}-${name ?? "shot"}.png`) });
        save();

        return send(200, after);
      }

      if (req.method === "POST" && req.url === "/stop") {
        save();
        send(200, { stopped: true });
        server.close();
        await context.close();
        rmSync(dir, { recursive: true, force: true });

        return;
      }

      send(404, { error: "Unknown route" });
    } catch (e) {
      send(500, { error: e instanceof Error ? e.message : String(e) });
    }
  });
});

server.listen(PORT, "127.0.0.1", () => console.log(`relay ready on http://127.0.0.1:${PORT} → ${OUT}`));
