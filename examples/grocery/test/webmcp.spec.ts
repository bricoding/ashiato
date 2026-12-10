import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { ChangeRecord } from "@ashiato/core";

/**
 * A fake `document.modelContext` (WebMCP draft, 2026-11-19), installed before the page loads. It
 * records registrations, honours `{ signal }` the way the draft does, and lets the test call a tool
 * the way a browser agent would. No model, no network.
 */
type FakeTool = {
  name: string;
  description: string;
  inputSchema?: unknown;
  annotations?: Record<string, boolean>;
  execute: (a: unknown, o: unknown) => Promise<unknown>;
};

type Fake = {
  live: Map<string, { gen: number; tool: FakeTool }>;
  log: [string, string, number][];
};

declare global {
  interface Window {
    fakeModelContext: Fake;
    heard: string[];
  }
}

/** `delayMs`: registration settles late, and rejects with AbortError if aborted first. `taken`: names another script already registered. */
async function install(page: Page, opts: { delayMs?: number; taken?: string[] } = {}) {
  await page.addInitScript(
    ({ delayMs, taken }) => {
      const live: Fake["live"] = new Map();
      const log: Fake["log"] = [];
      let gen = 0;
      const others = new Set(taken);

      const ctx = {
        registerTool(tool: FakeTool, options?: { signal?: AbortSignal }) {
          if (live.has(tool.name) || others.has(tool.name))
            return Promise.reject(new DOMException(`Duplicate tool "${tool.name}"`, "InvalidStateError"));
          const n = ++gen;
          live.set(tool.name, { gen: n, tool });
          log.push(["register", tool.name, n]);
          options?.signal?.addEventListener("abort", () => {
            if (live.get(tool.name)?.gen === n) live.delete(tool.name);
            log.push(["unregister", tool.name, n]);
          });

          if (!delayMs) return Promise.resolve(undefined);

          return new Promise((resolve, reject) =>
            setTimeout(() => {
              if (options?.signal?.aborted) reject(new DOMException("Registration aborted", "AbortError"));
              else resolve(undefined);
            }, delayMs),
          );
        },
      };

      Object.defineProperty(Document.prototype, "modelContext", { configurable: true, get: () => ctx });
      window.fakeModelContext = { live, log };
      window.heard = [];
      document.addEventListener("ashi-announce", (e) => window.heard.push((e as CustomEvent<string>).detail));
    },
    { delayMs: opts.delayMs ?? 0, taken: opts.taken ?? [] },
  );
}

/** Calls a registered tool the way a browser agent does, and returns its text. */
const callTool = (page: Page, name: string, args: unknown) =>
  page.evaluate(
    async ([name, args]) => {
      const entry = window.fakeModelContext.live.get(name as string);

      if (!entry) throw new Error(`No tool "${String(name)}" registered`);

      const res = (await entry.tool.execute(args, { signal: new AbortController().signal })) as {
        content: { text: string }[];
        isError?: boolean;
      };

      // What the agent receives: WebMCP JSON-stringifies the result.
      JSON.stringify(res);

      return { text: res.content.map((c) => c.text).join("\n"), isError: !!res.isError };
    },
    [name, args] as const,
  );

const heard = (page: Page) => page.evaluate(() => window.heard);
const names = (page: Page) => page.evaluate(() => [...window.fakeModelContext.live.keys()].sort());

const AGENT_CALLS: [string, unknown][] = [
  ["get_order_history", { limit: 3 }],
  ["add_to_cart", { sku: "sourdough", qty: 1 }],
  ["add_to_cart", { sku: "eggs", qty: 1 }],
  ["add_to_cart", { sku: "spinach", qty: 1 }],
  ["add_to_cart", { sku: "yogurt", qty: 2 }],
  ["add_to_cart", { sku: "coffee", qty: 1 }],
  ["add_to_cart", { sku: "bananas", qty: 1 }],
  ["substitute_item", { want: "oat-milk", use: "almond-milk", qty: 2 }],
  ["set_quantity", { sku: "eggs", qty: 2 }],
  ["place_order", { delivery: "sat-9-11" }],
];

/** The parts of a record that don't depend on who ran it or when. */
const shape = (r: ChangeRecord) => ({
  action: r.action,
  target: r.target,
  risk: r.risk,
  status: r.status,
  summary: r.summary,
  beforeText: r.beforeText,
  afterText: r.afterText,
  flag: r.flag,
  reviewed: r.reviewed,
});

const TOOLS = [
  "add_to_cart",
  "get_order_history",
  "place_order",
  "remove_from_cart",
  "review_cart_changes",
  "set_quantity",
  "substitute_item",
];

test("the page offers the grocery tools with schemas, and no tool that confirms, declines, undoes or keeps", async ({
  page,
}) => {
  await install(page);
  await page.goto("/?idle");
  await expect.poll(() => names(page)).toEqual(TOOLS);

  const tools = await page.evaluate(() =>
    Object.fromEntries(
      [...window.fakeModelContext.live].map(([k, v]) => [
        k,
        {
          description: v.tool.description,
          inputSchema: v.tool.inputSchema,
          annotations: v.tool.annotations,
        },
      ]),
    ),
  );

  for (const name of TOOLS) {
    expect(tools[name]!.description.length, name).toBeGreaterThan(10);
    expect(tools[name]!.inputSchema, name).toMatchObject({ type: "object" });
  }

  expect(tools.add_to_cart!.inputSchema).toMatchObject({ required: ["sku", "qty"] });
  expect(tools.substitute_item!.inputSchema).toMatchObject({ required: ["want", "use", "qty"] });
  expect(tools.get_order_history!.annotations).toMatchObject({ readOnlyHint: true });
  expect(tools.place_order!.annotations).toMatchObject({ consequentialHint: true, destructiveHint: true });
  expect(tools.add_to_cart!.annotations).toMatchObject({ destructiveHint: false });
  expect(TOOLS.filter((n) => /confirm|decline|revert|undo|keep|approve/i.test(n))).toEqual([]);
});

test("an agent calling the tools gets the same records and marks as the scripted run, and one announcement after it goes quiet", async ({
  page,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (e) => errors.push(e));
  await install(page);
  await page.goto("/?idle&agentIdleMs=1500");
  await expect.poll(() => names(page)).toEqual(TOOLS);
  await page.locator("#reset").focus();

  const results: Record<string, string> = {};

  for (const [name, args] of AGENT_CALLS) {
    const res = await callTool(page, name, args);
    expect(res.isError, `${name}: ${res.text}`).toBe(false);
    results[name] = res.text;
  }

  expect(results.get_order_history).toMatch(/^3 past orders found/);
  expect(results.set_quantity).toContain("Applied, can be undone.");
  expect(results.place_order).toContain("Waiting for the person to confirm on the site. Do not report this as done.");
  expect(results.place_order!.replaceAll("Do not report this as done.", "")).not.toMatch(/\b(done|placed)\b/i);

  // Silent during the run: the bridge started it, and only going quiet ends it.
  expect(await heard(page)).toEqual([]);
  await expect.poll(() => heard(page), { timeout: 5_000 }).toHaveLength(1);
  await page.waitForTimeout(1000);
  expect(await heard(page)).toEqual([
    "Browser agent made 8 changes to your cart. 1 needs your review. Checkout is waiting for you.",
  ]);

  const records = await page.evaluate(() => window.groceryExample.records());

  for (const r of records.filter((r) => r.status === "applied")) {
    await expect(page.locator(`ashi-mark[target="${r.target.id}"]`), r.summary).toContainText(
      r.flag ? /by agent · check this/ : /by agent/,
    );
  }

  expect(records.find((r) => r.risk === "irreversible")?.status).toBe("pending");
  expect(await page.evaluate(() => window.groceryExample.orderPlaced())).toBe(false);
  expect(records.every((r) => r.actor.name === "Browser agent" && r.intent === "Agent session")).toBe(true);
  await expect(page.locator("#reset")).toBeFocused();

  // The same records as the simulated agent's scripted run (export() drops the raw arguments).
  await page.evaluate(() => window.groceryExample.run());
  const scripted = await page.evaluate(() => window.groceryExample.records());
  expect(records.map(shape)).toEqual(scripted.map(shape));
  expect(errors).toEqual([]);
});

test("the finish tool ends the agent's run at once and returns the ledger's text", async ({ page }) => {
  await install(page);
  await page.goto("/?idle"); // default idle time: 45 s
  await expect.poll(() => names(page)).toEqual(TOOLS);
  await callTool(page, "add_to_cart", { sku: "coffee", qty: 1 });
  await callTool(page, "place_order", { delivery: "sat-9-11" });
  const done = await callTool(page, "review_cart_changes", {});
  expect(done.text).toBe(await page.evaluate(() => window.groceryExample.agentText()));
  expect(done.text).toContain("Do not report this as done.");
  await expect
    .poll(() => heard(page))
    .toEqual(["Browser agent made 1 change to your cart. Checkout is waiting for you."]);
});

test("bad arguments are refused with a reason and change nothing", async ({ page }) => {
  await install(page);
  await page.goto("/?idle");
  await expect.poll(() => names(page)).toEqual(TOOLS);
  const res = await callTool(page, "add_to_cart", { sku: "caviar", qty: 1 });
  expect(res).toEqual({ isError: true, text: 'There is no product "caviar".\nNothing was changed.' });
  expect((await callTool(page, "set_quantity", { sku: "eggs", qty: 2 })).isError).toBe(true);
  expect(await page.evaluate(() => window.groceryExample.records())).toEqual([]);
  await expect(page.locator("ashi-mark")).toHaveCount(0);
});

test("Clear cart unregisters the previous ledger's tools and offers fresh ones", async ({ page }) => {
  await install(page);
  await page.goto("/?idle");
  await expect.poll(() => names(page)).toEqual(TOOLS);
  const first = await page.evaluate(() => [...window.fakeModelContext.live.values()].map((v) => v.gen));
  await callTool(page, "add_to_cart", { sku: "coffee", qty: 1 });
  await page.locator("#reset").click();
  await expect.poll(() => names(page)).toEqual(TOOLS);

  const { log, gens } = await page.evaluate(() => ({
    log: window.fakeModelContext.log,
    gens: [...window.fakeModelContext.live.values()].map((v) => v.gen),
  }));

  for (const g of first) expect(log, `tool #${g} unregistered`).toContainEqual(["unregister", expect.any(String), g]);
  expect(gens.filter((g) => first.includes(g))).toEqual([]);
  // The fresh tools write to the fresh ledger.
  expect(await page.evaluate(() => window.groceryExample.records())).toEqual([]);
  expect((await callTool(page, "add_to_cart", { sku: "coffee", qty: 1 })).isError).toBe(false);
  expect((await page.evaluate(() => window.groceryExample.records())).map((r) => r.summary)).toEqual([
    "Added Coffee beans, medium",
  ]);
});

test("a tool an agent kept from before Clear cart refuses and leaves the cart alone", async ({ page }) => {
  await install(page);
  await page.goto("/?idle");
  await expect.poll(() => names(page)).toEqual(TOOLS);
  await page.evaluate(() => {
    (window as unknown as { stale: FakeTool }).stale = window.fakeModelContext.live.get("add_to_cart")!.tool;
  });
  await page.locator("#reset").click();

  const res = await page.evaluate(async () => {
    const r = (await (window as unknown as { stale: FakeTool }).stale.execute({ sku: "coffee", qty: 1 }, {})) as {
      content: { text: string }[];
      isError?: boolean;
    };

    return { isError: !!r.isError, text: r.content.map((c) => c.text).join("\n") };
  });

  expect(res.isError).toBe(true);
  expect(res.text).toContain("Nothing was changed.");
  await expect(page.locator("#cart-list")).toContainText("Your cart is empty.");
  expect(await page.evaluate(() => window.groceryExample.records())).toEqual([]);
});

test("a duplicate tool name and an abort before registration settles cause no page error", async ({ page }) => {
  const errors: Error[] = [];
  const warnings: string[] = [];
  page.on("pageerror", (e) => errors.push(e));
  page.on("console", (m) => {
    if (m.type() === "warning") warnings.push(m.text());
  });
  await install(page, { delayMs: 300, taken: ["get_order_history"] });
  await page.goto("/?idle");
  // Clear cart before the first registrations settle: they reject with AbortError.
  await page.locator("#reset").click();
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
  expect(warnings.filter((w) => w.includes("get_order_history"))).toHaveLength(2);
  expect(warnings.filter((w) => /AbortError|aborted/i.test(w))).toEqual([]);
  expect(await names(page)).toEqual(TOOLS.filter((n) => n !== "get_order_history"));
});

test("a substitution is refused when the wanted item is in stock, and its flag says what the site knows", async ({
  page,
}) => {
  await install(page);
  await page.goto("/?idle");
  await expect.poll(() => names(page)).toEqual(TOOLS);
  const res = await callTool(page, "substitute_item", { want: "eggs", use: "almond-milk", qty: 1 });
  expect(res).toEqual({ isError: true, text: "Free-range eggs is in stock. Use add_to_cart.\nNothing was changed." });
  expect((await callTool(page, "substitute_item", { want: "oat-milk", use: "almond-milk", qty: 2 })).isError).toBe(
    false,
  );
  const [r] = await page.evaluate(() => window.groceryExample.records());
  expect(r?.flag).toEqual({ reason: "Oat milk is out of stock, so the agent picked almond milk." });
});

test("the assistant's reply names the flagged change from its record, and drops it once undone", async ({ page }) => {
  await install(page);
  await page.goto("/?idle");
  await page.evaluate(() => window.groceryExample.run());
  await expect(page.locator("#asst-msg")).toContainText(
    "One thing to check: Oat milk is out of stock, so the agent picked almond milk.",
  );
  await page
    .locator('ashi-review[surface="site"]')
    .getByRole("button", { name: "Undo: Swapped oat milk for almond milk" })
    .click();
  await expect(page.locator("#asst-msg")).not.toContainText("to check");
});

test("a pending order freezes the cart lines and total at call time; agent arguments don't change it", async ({
  page,
}) => {
  await install(page);
  await page.goto("/?idle");
  await expect.poll(() => names(page)).toEqual(TOOLS);
  await callTool(page, "add_to_cart", { sku: "eggs", qty: 1 });
  await callTool(page, "add_to_cart", { sku: "coffee", qty: 1 });
  expect((await callTool(page, "place_order", { delivery: "sat-9-11", total: 0, lines: [] })).isError).toBe(false);

  const after = await page.evaluate(() =>
    (window as unknown as { groceryWebmcp: { pendingOrderAfter(): unknown } }).groceryWebmcp.pendingOrderAfter(),
  );

  expect(after).toEqual({
    delivery: "sat-9-11",
    lines: [
      { sku: "eggs", qty: 1, name: "Free-range eggs", price: 5.99 },
      { sku: "coffee", qty: 1, name: "Coffee beans, medium", price: 16 },
    ],
    total: 21.99,
  });
  expect(await page.evaluate(() => window.groceryExample.orderPlaced())).toBe(false);
});

test("?agentIdleMs is clamped to at least 100 ms", async ({ page }) => {
  await install(page);
  await page.goto("/?idle&agentIdleMs=1");
  await expect.poll(() => names(page)).toEqual(TOOLS);

  const early = await page.evaluate(async () => {
    await window.fakeModelContext.live.get("add_to_cart")!.tool.execute({ sku: "coffee", qty: 1 }, {});
    await new Promise((r) => setTimeout(r, 40));

    return window.heard.length;
  });

  expect(early).toBe(0);
  await expect.poll(() => heard(page)).toHaveLength(1);
});
