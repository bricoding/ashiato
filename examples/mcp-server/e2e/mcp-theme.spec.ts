// The panel follows the host's theme (audit finding E, 2026-12-02): data-theme and colour-scheme are dark
// when the host says dark, light when it says light, the OS preference until the host says anything, and
// there is no opaque box around the card. The card itself is the same night-sky panel on every host.
import { expect, test } from "@playwright/test";
import type { Frame, Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { REVIEW_URI } from "@ashiato/mcp-app";

const SITE = `http://localhost:${process.env.ASHIATO_MCP_PORT ?? 4311}`;
const HOST = `http://localhost:${process.env.ASHIATO_MCP_HOST_PORT ?? 4312}`;

const PANEL_SURFACE = "#15121e";

let client: Client;
let html: string;

test.beforeAll(async () => {
  client = new Client({ name: "e2e-theme", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), {
      authProvider: { token: async () => process.env.ASHIATO_MCP_TOKEN! },
    }),
  );
  // SAFETY: the server serves the review panel as a text resource, so the first content has `text`.
  html = ((await client.readResource({ uri: REVIEW_URI })).contents[0] as { text: string }).text;
});

test.afterAll(async () => {
  await client?.close();
});

async function hostPage(page: Page): Promise<void> {
  await page.exposeFunction("hostCallTool", () => ({ content: [] }));
  await page.exposeFunction("hostAppTools", () => []);
  await page.goto(HOST);
  await page.waitForFunction(() => "fakeHost" in window);
}

const frameOf = (page: Page): Frame => page.frames().find((f) => f !== page.mainFrame())!;

/** What the frame resolves: the root's attribute, colour scheme and surface token, the page's background, and the card's own. */
const look = (f: Frame) =>
  f.evaluate(() => {
    const root = document.documentElement;
    const card = document.querySelector("ashi-review")!.shadowRoot!.querySelector(".panel")!;

    return {
      theme: root.getAttribute("data-theme"),
      scheme: getComputedStyle(root).colorScheme,
      surface: getComputedStyle(root).getPropertyValue("--ashi-panel-surface").trim(),
      page: getComputedStyle(root).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
      card: getComputedStyle(card).backgroundColor,
    };
  });

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

test.describe("the panel's theme", () => {
  test("a host that says dark gets the dark tokens, and follows it back to light", async ({ page }) => {
    await hostPage(page);
    await page.evaluate((h) => window.fakeHost.mount(h, { theme: "dark" }), html);
    await expect.poll(() => look(frameOf(page)).then((l) => l.theme)).toBe("dark");
    let l = await look(frameOf(page));
    expect(l).toMatchObject({ scheme: "dark", surface: PANEL_SURFACE, card: rgb(PANEL_SURFACE) });
    // No white box around the card: the page itself paints nothing.
    expect(l.page).toBe("rgba(0, 0, 0, 0)");
    expect(l.body).toBe("rgba(0, 0, 0, 0)");

    await page.evaluate(() => window.fakeHost.setTheme("light"));
    await expect.poll(() => look(frameOf(page)).then((x) => x.theme)).toBe("light");
    l = await look(frameOf(page));
    expect(l).toMatchObject({ scheme: "light", surface: PANEL_SURFACE, card: rgb(PANEL_SURFACE) });
  });

  test("the host's word beats the OS: light host, dark OS", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "dark" });
    const page = await context.newPage();
    await hostPage(page);
    await page.evaluate((h) => window.fakeHost.mount(h, { theme: "light" }), html);
    await expect.poll(() => look(frameOf(page)).then((l) => l.theme)).toBe("light");
    expect(await look(frameOf(page))).toMatchObject({ surface: PANEL_SURFACE, card: rgb(PANEL_SURFACE) });
    await context.close();
  });

  test("a host that says nothing gets the OS preference", async ({ browser }) => {
    for (const colorScheme of ["dark", "light"] as const) {
      const context = await browser.newContext({ colorScheme });
      const page = await context.newPage();
      await hostPage(page);
      await page.evaluate((h) => window.fakeHost.mount(h), html);
      await expect.poll(() => look(frameOf(page)).then((l) => l.surface)).toBe(PANEL_SURFACE);
      const l = await look(frameOf(page));
      expect(l).toMatchObject({ theme: null, scheme: "light dark", card: rgb(PANEL_SURFACE) });
      await context.close();
    }
  });
});
