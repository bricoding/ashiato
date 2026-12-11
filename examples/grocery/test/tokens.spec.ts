import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { tokenReport, tokenReportMarkdown } from "@ashiato/verify";
import type { TokenRun, TokenStep } from "@ashiato/verify";

/**
 * The token report (SPEC "Token measurement"): the grocery story three ways, with no model, and an
 * estimate of what the agent reads in each. It asserts only that every run completed and left the
 * same cart, never the numbers. The report is attached as token-report.json and token-report.md.
 */

type FakeTool = {
  name: string;
  description: string;
  inputSchema?: unknown;
  execute: (a: unknown, o: unknown) => Promise<unknown>;
};

declare global {
  interface Window {
    fakeTools: Map<string, FakeTool>;
  }
}

/** A minimal fake `document.modelContext` (WebMCP draft, 2026-11-19), as in webmcp.spec.ts. */
async function install(page: Page) {
  await page.addInitScript(() => {
    const live = new Map<string, FakeTool>();

    const ctx = {
      registerTool(tool: FakeTool, options?: { signal?: AbortSignal }) {
        if (live.has(tool.name))
          return Promise.reject(new DOMException(`Duplicate tool "${tool.name}"`, "InvalidStateError"));
        live.set(tool.name, tool);
        options?.signal?.addEventListener("abort", () => {
          if (live.get(tool.name) === tool) live.delete(tool.name);
        });

        return Promise.resolve(undefined);
      },
    };

    Object.defineProperty(Document.prototype, "modelContext", { configurable: true, get: () => ctx });
    window.fakeTools = live;
  });
}

/** Calls a tool the way a browser agent does and returns the text it reads. */
const callTool = (page: Page, name: string, args: unknown) =>
  page.evaluate(
    async ([name, args]) => {
      const tool = window.fakeTools.get(name as string);

      if (!tool) throw new Error(`No tool "${String(name)}" registered`);

      const res = (await tool.execute(args, { signal: new AbortController().signal })) as {
        content: { text: string }[];
        isError?: boolean;
      };

      return { text: res.content.map((c) => c.text).join("\n"), isError: !!res.isError };
    },
    [name, args] as const,
  );

const AGENT_CALLS: [string, Record<string, unknown>][] = [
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

const TOOLS = [
  "add_to_cart",
  "get_order_history",
  "place_order",
  "remove_from_cart",
  "set_quantity",
  "substitute_item",
];

/** The cart as the page shows it: lines and total. Compared across runs, never used to infer records. */
const cartOf = (page: Page) =>
  page.evaluate(() => ({
    lines: [...document.querySelectorAll("#cart-list li")].map(
      (li) =>
        (li.querySelector(".line-name")?.textContent ?? "") + " " + (li.querySelector(".line-meta")?.textContent ?? ""),
    ),
    total: document.getElementById("cart-total")?.textContent ?? "",
  }));

/** Width and height from a PNG's IHDR chunk. */
const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

interface Outcome {
  run: TokenRun;
  cart: Awaited<ReturnType<typeof cartOf>>;
}

/** What the agent reads before any call: each offered tool's name, description and input schema. */
const toolDefinitions = (page: Page) =>
  page.evaluate(() =>
    [...window.fakeTools.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({ name: t.name, text: `${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema ?? {})}` })),
  );

/** Ashiato's own panels. A plain site has none of them. */
const PANELS = "ashi-review, ashi-presence, ashi-confirm, ashi-announcer";

/**
 * Loads the page (always `?idle`, so the simulated agent doesn't start), makes the same calls, and
 * records what the agent reads. `site` is the store's own viewport: what an agent reading the page
 * would read (not the demo's harness panel or logs).
 */
async function runStory(
  page: Page,
  opts: {
    name: string;
    model: string;
    query: string;
    tools: string[];
    readPage?: boolean;
    finish?: string;
    plain?: boolean;
  },
): Promise<Outcome> {
  await page.goto(`/?idle${opts.query}`);
  await expect.poll(() => page.evaluate(() => [...window.fakeTools.keys()].sort())).toEqual(opts.tools);
  const site = page.locator(".viewport").first();

  // The plain page renders none of Ashiato's panels, so its snapshots hold only what a plain site would.
  if (opts.plain) await expect(page.locator(PANELS)).toHaveCount(0);
  else await expect(site.locator("ashi-review, ashi-presence, ashi-confirm")).toHaveCount(3);

  const steps: TokenStep[] = [
    {
      name: "tool definitions",
      reads: (await toolDefinitions(page)).map((t) => ({ kind: "text" as const, label: t.name, text: t.text })),
    },
  ];

  let cart: Outcome["cart"] | undefined;

  for (const [name, args] of AGENT_CALLS) {
    // "Same cart" compares the lines before the order step.
    if (name === "place_order") cart = await cartOf(page);
    const res = await callTool(page, name, args);
    expect(res.isError, `${opts.name}, ${name}: ${res.text}`).toBe(false);
    const step: TokenStep = { name, reads: [{ kind: "text", label: "result", text: res.text }] };

    if (opts.readPage) step.reads.push({ kind: "text", label: "site ariaSnapshot()", text: await site.ariaSnapshot() });
    steps.push(step);
  }

  if (opts.finish) {
    const res = await callTool(page, opts.finish, {});
    expect(res.isError, `${opts.name}, ${opts.finish}: ${res.text}`).toBe(false);
    steps.push({ name: opts.finish, reads: [{ kind: "text", label: "result", text: res.text }] });
  }

  if (opts.readPage) {
    steps.push({
      name: "screenshot",
      reads: [{ kind: "image", label: "site viewport element", ...pngSize(await site.screenshot()) }],
    });
  }

  // Plain pages write nothing to the ledger.
  if (opts.plain) expect(await page.evaluate(() => window.groceryExample.records())).toEqual([]);

  return { run: { name: opts.name, model: opts.model, steps }, cart: cart! };
}

test("token report: the grocery story with Ashiato, plain reading the page, and plain with informative results", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // place_order must stop at "waiting for the person" in every run: no order call reaches the server.
  const orders: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/order") orders.push(r.url());
  });
  await install(page);

  const ashiato = await runStory(page, {
    name: "With Ashiato",
    query: "",
    tools: [...TOOLS, "review_cart_changes"].sort(),
    finish: "review_cart_changes",
    model:
      "Reads the tool definitions, each tool result (ending with the ledger's text), then one review_cart_changes result. Never reads the page.",
  });

  const ashiatoRecords = await page.evaluate(() => window.groceryExample.records());
  expect(ashiatoRecords.find((r) => r.risk === "irreversible")?.status).toBe("pending");

  const reading = await runStory(page, {
    name: "Plain, reading the page",
    query: "&plain",
    tools: TOOLS,
    readPage: true,
    plain: true,
    model:
      'Plain tools that answer "Done.". Reads the tool definitions, each result and the store viewport\'s ariaSnapshot() after each call, then one screenshot of the store viewport element at the end.',
  });

  const informative = await runStory(page, {
    name: "Plain, informative results",
    query: "&plain=informative",
    tools: TOOLS,
    plain: true,
    model:
      "Plain tools whose results describe the change and the cart. Reads the tool definitions and each result only. The fair baseline.",
  });

  expect(ashiato.cart.lines).toHaveLength(7);
  expect(reading.cart).toEqual(ashiato.cart);
  expect(informative.cart).toEqual(ashiato.cart);

  // Both runs carry the same facts: the swap is flagged for the person to check (Ashiato says so in
  // the finish tool's ledger text, the informative plain tools in the substitute's own result).
  const said = (o: Outcome, step: string) =>
    o.run.steps
      .find((s) => s.name === step)!
      .reads.map((r) => (r.kind === "text" ? r.text : ""))
      .join("\n");

  expect(said(ashiato, "review_cart_changes")).toContain("flagged for review");
  expect(said(informative, "substitute_item")).toContain("the person may want to check the swap");
  expect(orders).toEqual([]);
  expect(errors).toEqual([]);

  const report = tokenReport([ashiato.run, reading.run, informative.run]);
  await testInfo.attach("token-report.json", {
    body: JSON.stringify(report, null, 2),
    contentType: "application/json",
  });
  await testInfo.attach("token-report.md", { body: tokenReportMarkdown(report), contentType: "text/markdown" });
  console.log(report.summary);
});
