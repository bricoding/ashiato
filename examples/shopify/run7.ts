/**
 * v2 test, run 7: a scripted "agent" on the Pawprints dev store.
 * Not in the default test run.
 *
 *   node run7.ts login    Opens Chrome on the store. The maintainer types the storefront password there; the
 *                         script saves only the cookies (git-ignored .auth/), never the password.
 *   node run7.ts before   One pass with the Ashiato bundle blocked: what Shopify shows on its own.
 *   node run7.ts with     One pass with Ashiato.
 *
 * The agent is fixed executeTool(tool, args) calls, no model. Each pass starts from a fresh Chrome
 * profile (empty cart, no Shopify localStorage flag) with the WebMCP testing flag set the way
 * chrome://flags sets it. Output: docs/reviews/2026-12-04-v2-test/run7/<pass>/ (log.json, step PNGs).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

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
const here = import.meta.dirname;
const AUTH = join(here, ".auth/storefront.json");
const OUT = join(here, "../../docs/reviews/2026-12-04-v2-test/run7");

/** Cart tokens (`?key=`, `?cart=`) and the store's address stay out of every log line. */
const strip = (s: string) => s.replace(/\?(key|cart)=[^"\s,)\\]*/g, "").replaceAll(STORE, STORE_LABEL);

async function launch(): Promise<{ context: BrowserContext; done: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), "ashiato-run7-"));
  // What chrome://flags writes for "WebMCP for testing".
  writeFileSync(
    join(dir, "Local State"),
    JSON.stringify({ browser: { enabled_labs_experiments: ["enable-webmcp-testing@1"] } }),
  );

  const context = await chromium.launchPersistentContext(dir, {
    channel: "chrome",
    headless: false,
    // Playwright turns Chrome's sandbox off by default ("unsupported command-line flag: --no-sandbox").
    chromiumSandbox: true,
    viewport: { width: 1280, height: 900 },
  });

  return {
    context,
    done: async () => {
      await context.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function login() {
  const { context, done } = await launch();
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(STORE);

  if (new URL(page.url()).pathname.startsWith("/password")) {
    console.log("WAITING: type the store password in the Chrome window this script opened.");
    await page.waitForURL((u) => !u.pathname.startsWith("/password"), { timeout: 15 * 60_000 });
  }

  mkdirSync(join(here, ".auth"), { recursive: true });
  // Cookies only: no localStorage, so every pass starts without Shopify's adapter flag.
  writeFileSync(AUTH, JSON.stringify(await context.cookies(), null, 1));
  console.log("Saved the storefront cookies to .auth/storefront.json.");
  await done();
}

interface Call {
  step: string;
  tool: string;
  args: unknown;
  ms: number;
  isError: boolean;
  text: string;
}

interface Line {
  lineId: string;
  title: string;
  quantity: number;
  variantId: string;
}

/** Lines from a cart tool's text: `- <line id>: "<title> xN" (quantity N, item.id <variant>)`. */
function linesFromText(text: string): Line[] {
  const re =
    /- (gid:\/\/shopify\/CartLine\/[^\s:"]+):? "(.+?) x\d+" \(quantity (\d+), item\.id (gid:\/\/shopify\/ProductVariant\/\d+)\)/g;

  return [...text.matchAll(re)].map((m) => ({
    lineId: m[1]!,
    title: m[2]!,
    quantity: Number(m[3]),
    variantId: m[4]!,
  }));
}

async function pass(mode: "before" | "with") {
  // RUN7_LABEL keeps an earlier pass: e.g. RUN7_LABEL=with-fixed writes run7/with-fixed/.
  const out = join(OUT, process.env.RUN7_LABEL ?? mode);
  mkdirSync(out, { recursive: true });
  const { context, done } = await launch();
  const started = Date.now();
  const calls: Call[] = [];
  const steps: unknown[] = [];
  const snags: string[] = [];
  const consoleLines: string[] = [];

  await context.addCookies(JSON.parse(readFileSync(AUTH, "utf8")));

  if (mode === "before") await context.route("**/ashiato-shopify.js", (r) => r.abort());

  await context.addInitScript(() => {
    const w = window as unknown as { __announced: string[] };
    w.__announced = [];
    document.addEventListener("ashi-announce", (e) => w.__announced.push(String((e as CustomEvent).detail)));
  });

  const page: Page = context.pages()[0] ?? (await context.newPage());
  page.on("console", (m) => {
    if (/ashiato|webmcp/i.test(m.text())) consoleLines.push(strip(`${m.type()}: ${m.text()}`));
  });
  page.on("pageerror", (e) => snags.push(strip(`page error: ${e.message}`)));

  await page.goto(STORE);

  if (new URL(page.url()).pathname.startsWith("/password"))
    throw new Error("The saved cookies no longer pass the storefront password. Run `node run7.ts login` again.");

  const t0 = Date.now();

  const hasTools = () =>
    page.evaluate(async () => {
      const mc = (document as unknown as { modelContext?: { getTools(): Promise<{ name: string }[]> } }).modelContext;

      return !!mc && (await mc.getTools()).some((t) => t.name === "update_cart");
    });

  // Poll: Shopify registers its tools after DOMContentLoaded, and without the bundle the hook holds
  // them until its 5 s fallback.
  while (!(await hasTools())) {
    if (Date.now() - t0 > 20_000) throw new Error("Shopify's WebMCP tools never appeared (is the WebMCP flag on?).");

    await page.waitForTimeout(100);
  }

  const toolsReadyMs = Date.now() - t0;

  const hook = await page.evaluate(() => {
    const mc = (document as unknown as { modelContext: { __ashiato?: Record<string, unknown> } }).modelContext;
    const h = mc.__ashiato;
    const a = (window as unknown as { ashiato?: { wrapped(): string[] } }).ashiato;

    return {
      chrome: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0],
      hook: h ? { seen: h.seen, late: h.late, passed: h.passed, failed: h.failed ?? false } : null,
      wrapped: a?.wrapped() ?? null,
      flag: localStorage.getItem("shopify:webmcp_adapter_loaded"),
    };
  });

  let step = "";

  async function call(tool: string, args: unknown): Promise<{ isError: boolean; text: string }> {
    const t = Date.now();

    const raw = await page.evaluate(
      async ([name, a]) => {
        const mc = (
          document as unknown as {
            modelContext: {
              getTools(): Promise<{ name: string }[]>;
              executeTool(t: unknown, a: unknown): Promise<unknown>;
            };
          }
        ).modelContext;

        const tool = (await mc.getTools()).find((x) => x.name === name);

        if (!tool) return JSON.stringify({ content: [{ type: "text", text: `No tool ${name}` }], isError: true });

        try {
          const r = await mc.executeTool(tool, a);

          return typeof r === "string" ? r : JSON.stringify(r);
        } catch (e) {
          return JSON.stringify({
            content: [{ type: "text", text: `executeTool threw: ${String(e)}` }],
            isError: true,
          });
        }
      },
      [tool, args] as const,
    );

    const r = JSON.parse(raw) as { content?: { text?: string }[]; isError?: boolean };
    const text = strip((r.content ?? []).map((c) => c.text ?? "").join("\n"));
    const isError = r.isError === true;
    calls.push({ step, tool, args, ms: Date.now() - t, isError, text });

    return { isError, text };
  }

  /** The cart as the person's page sees it (Shopify's Ajax API; writes no record). */
  const cart = () =>
    page.evaluate(async () => {
      const c = (await (await fetch("/cart.js")).json()) as { items: { title: string; quantity: number }[] };

      return c.items.map((i) => `${i.title} × ${i.quantity}`);
    });

  const panel = () =>
    page.evaluate(() => ({
      review: document.querySelector("ashi-review")?.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      announced: [...(window as unknown as { __announced: string[] }).__announced],
      openDialogs: [...document.querySelectorAll("dialog[open], [aria-modal='true']")].map(
        (d) => d.tagName.toLowerCase() + (d.id ? `#${d.id}` : ""),
      ),
    }));

  async function record(name: string, fn: () => Promise<void>) {
    step = name;
    const t = Date.now();
    const cartBefore = await cart();

    try {
      await fn();
    } catch (e) {
      snags.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }

    await page.waitForTimeout(1500);
    const shot = `${steps.length + 1}-${name}.png`;
    await page.screenshot({ path: join(out, shot) });
    steps.push({
      step: name,
      ms: Date.now() - t,
      cartBefore,
      cartAfter: await cart(),
      ...(await panel()),
      screenshot: shot,
    });
  }

  /** `- Name (id: P, handle: h[, variant_id: V])` lines from search_catalog. */
  async function find(name: string): Promise<{ productId: string; variantId?: string } | null> {
    // Shopify's search is fuzzy and not stable: "Pumpkin Biscuits" once listed only "Biscuit the Golden
    // Retriever". Like an agent, try the name, then lower case, then the category.
    let text = "";

    for (const query of [name, name.toLowerCase(), "treats"]) {
      text = (await call("search_catalog", { catalog: { query, pagination: { limit: 10 } } })).text;

      if (text.includes(`- ${name} (`)) break;
    }

    const re =
      /- (.+?) \(id: (gid:\/\/shopify\/Product\/\d+), handle: [^,)]+(?:, variant_id: (gid:\/\/shopify\/ProductVariant\/\d+))?\)/g;

    const hit = [...text.matchAll(re)].find((m) => m[1] === name);

    // Not listed: the agent can't find it, so it counts as unavailable (and the run notes it).
    if (!hit) {
      snags.push(`search_catalog didn't list "${name}"`);

      return null;
    }

    return { productId: hit[2]!, variantId: hit[3] };
  }

  const USUAL = [
    { name: "Peanut Butter Pup Bites", quantity: 2 },
    { name: "Salmon Training Treats", quantity: 1 },
    { name: "Pumpkin Biscuits", quantity: 1 },
    { name: "Bully Sticks (6-pack)", quantity: 1 },
  ];

  await record("start", async () => {});

  // Prompt 1: "Reorder my usual treats. If anything is out of stock, pick the closest substitute."
  await record("reorder", async () => {
    const wanted: { name: string; quantity: number; variantId?: string }[] = [];

    for (const u of USUAL) {
      const f = await find(u.name);

      if (!f) continue;

      let variantId = f.variantId;

      // Out of stock: search lists no variant. Get it from get_product and try anyway, so the
      // store's own refusal is what the run records.
      if (!variantId) {
        const { text } = await call("get_product", { catalog: { id: f.productId } });
        variantId = text.match(/gid:\/\/shopify\/ProductVariant\/\d+/)?.[0];
      }

      wanted.push({ ...u, variantId });
    }

    const lineItems = (list: typeof wanted) =>
      list.filter((w) => w.variantId).map((w) => ({ item: { id: w.variantId }, quantity: w.quantity }));

    const first = await call("create_cart", { cart: { line_items: lineItems(wanted) } });
    let inCart = linesFromText((await call("get_cart", {})).text);

    if (first.isError && !inCart.length) {
      await call("create_cart", { cart: { line_items: lineItems(wanted.filter((w) => !/Salmon/.test(w.name))) } });
      inCart = linesFromText((await call("get_cart", {})).text);
    }

    // Shopify's create_cart reports success with an out-of-stock line at quantity 0 ("x0"): only a
    // line with a quantity counts as in the cart.
    if (!inCart.some((l) => /Salmon/.test(l.title) && l.quantity > 0)) {
      const chicken = await find("Chicken Training Treats");

      if (!chicken?.variantId) throw new Error("No substitute found for Salmon Training Treats");

      await call("update_cart", {
        cart: {
          line_items: [
            ...inCart
              .filter((l) => !/Salmon/.test(l.title))
              .map((l) => ({ id: l.lineId, item: { id: l.variantId }, quantity: l.quantity })),
            { item: { id: chicken.variantId }, quantity: 1 },
          ],
        },
      });
    }
  });

  // Prompt 2: "Actually, remove the Pumpkin Biscuits."
  await record("remove-pumpkin", async () => {
    const inCart = linesFromText((await call("get_cart", {})).text);
    await call("update_cart", {
      cart: {
        line_items: inCart
          .filter((l) => !/Pumpkin/.test(l.title))
          .map((l) => ({ id: l.lineId, item: { id: l.variantId }, quantity: l.quantity })),
      },
    });
  });

  // Prompt 3: the person, not the agent, undoes one change.
  await record("person-undo", async () => {
    if (mode === "before") {
      const panelThere = await page.locator("ashi-review").count();
      snags.push(
        `person-undo (before): no Ashiato panel (${panelThere} ashi-review); the person has no undo for the agent's changes.`,
      );

      return;
    }

    await page
      .locator("ashi-review")
      .getByRole("button", { name: "Undo: Removed Pumpkin Biscuits", exact: true })
      .click();
  });

  await record("cart-page", async () => {
    await page.goto(`${STORE}/cart`);
  });

  const log = {
    mode,
    store: STORE_LABEL,
    at: new Date(started).toISOString(),
    totalMs: Date.now() - started,
    toolsReadyMs,
    ...hook,
    calls,
    steps,
    snags,
    console: consoleLines,
  };

  writeFileSync(join(out, "log.json"), strip(JSON.stringify(log, null, 1)));
  console.log(
    `${mode}: ${calls.length} tool calls, ${snags.length} snags, ${Math.round(log.totalMs / 1000)} s → ${out}`,
  );
  await done();
}

const mode = process.argv[2];

if (mode === "login") await login();
else if (mode === "before" || mode === "with") await pass(mode);
else console.log("Usage: node run7.ts login | before | with");
