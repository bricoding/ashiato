// WP9b's done-when, against a fake MCP Apps host (D37): an MCP agent shops through the sample
// server; its changes land in the person's server ledger; the review panel renders inside the host
// and undo round-trips (the site page's mark clears); the panel's link opens the site page, where
// the person confirms with a passkey against the same ledger. A host that drops `_meta` gets a
// read-only panel. Agent changes never move focus.
import { expect, test } from "@playwright/test";
import type { BrowserContext, CDPSession, FrameLocator, Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { APP_TOOLS, REVIEW_URI, statusOf } from "@ashiato/mcp-app";
import type { ReviewView, ToolResultLike } from "@ashiato/mcp-app";
import { replyCheck } from "@ashiato/verify/reply";

const SITE = `http://localhost:${process.env.ASHIATO_MCP_PORT ?? 4311}`;
const HOST = `http://localhost:${process.env.ASHIATO_MCP_HOST_PORT ?? 4312}`;

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

async function mcpAgent(): Promise<Client> {
  const client = new Client({ name: "e2e-agent", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), {
      authProvider: { token: async () => process.env.ASHIATO_MCP_TOKEN! },
    }),
  );

  return client;
}

async function authenticator(page: Page): Promise<{ cdp: CDPSession; id: string }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");

  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  return { cdp, id: authenticatorId };
}

/** The host page, with its MCP client calls and the app-tool list wired to the test's agent client. */
async function hostPage(context: BrowserContext, client: Client): Promise<Page> {
  const host = await context.newPage();
  await host.exposeFunction("hostCallTool", (p: { name: string; arguments?: Record<string, unknown> }) =>
    client.callTool(p),
  );
  await host.exposeFunction("hostAppTools", async () => {
    const { tools } = await client.listTools();

    return tools
      .filter((t) =>
        ((t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility ?? ["model", "app"]).includes(
          "app",
        ),
      )
      .map((t) => t.name);
  });
  await host.goto(HOST);
  await host.waitForFunction(() => "fakeHost" in window);

  return host;
}

const panelHtml = async (client: Client) =>
  ((await client.readResource({ uri: REVIEW_URI })).contents[0] as { text: string }).text;

const panel = (host: Page): FrameLocator => host.frameLocator("iframe");

test.describe.serial("the MCP App, end to end", () => {
  let client: Client;
  let site: Page;
  let host: Page;
  let siteAuth: { cdp: CDPSession; id: string };
  /** The last agent-tool result the host was sent. */
  let last: ToolResult;
  /** Every agent-tool result of the first run, in order. */
  const sent: ToolResult[] = [];
  const errors: string[] = [];

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    client = await mcpAgent();
    site = await context.newPage();
    site.on("pageerror", (e) => errors.push(`site: ${e.message}`));
    await site.goto(SITE);
    // Sign in with the terminal code, then enrol a passkey (also with its code, and before any run).
    await site.getByLabel("Sign-in code").fill(process.env.ASHIATO_MCP_SIGNIN_CODE!);
    await site.getByRole("button", { name: "Sign in" }).click();
    await site.waitForFunction(() => !!window.mcpSite?.remote);
    await site.evaluate(() => window.mcpSite.ready);
    siteAuth = await authenticator(site);
    await site.getByLabel("Enrolment code").fill(process.env.ASHIATO_MCP_ENROL_CODE!);
    await site.getByRole("button", { name: "Create a passkey" }).click();
    await expect(site.locator("#passkey-status")).toHaveText("Passkey created. You can use it to confirm orders.");
    host = await hostPage(context, client);
    host.on("pageerror", (e) => errors.push(`host: ${e.message}`));
    host.on("console", (m) => {
      if (m.type() === "error") errors.push(`host console: ${m.text()}`);
    });
  });
  test.afterAll(async () => {
    await client?.close();
  });

  test("the agent's calls show in the panel, and focus stays put through them", async () => {
    await host.evaluate((html) => window.fakeHost.mount(html), await panelHtml(client));
    const send = (r: ToolResult) => host.evaluate((r) => window.fakeHost.sendToolResult(r as never), r as never);

    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      await send(r);
      last = r;
      sent.push(r);

      return r;
    };

    await call("get_order_history", { limit: 3 });
    await call("add_to_cart", { sku: "sourdough", qty: 1 });
    const p = panel(host);
    await expect(p.getByRole("heading", { level: 2 })).toHaveText(/Shopping agent is working/);
    // The panel runs under the default CSP (no connect-src) in an opaque-origin frame, so it is self-contained.
    const frame = host.frames().find((f) => f !== host.mainFrame())!;
    expect(
      await frame.evaluate(() =>
        fetch("/api/session").then(
          () => "reached",
          () => "blocked",
        ),
      ),
    ).toBe("blocked");
    expect(await frame.evaluate(() => origin)).toBe("null");
    // The probe's own CSP reports are expected; any other error is not.
    await expect.poll(() => errors.filter((e) => e.includes("Content Security Policy")).length).toBeGreaterThan(0);
    errors.splice(
      0,
      errors.length,
      ...errors.filter((e) => !(e.includes("/api/session") && e.includes("Content Security Policy"))),
    );
    // The person is on the site page meanwhile: focus there must survive the agent's changes.
    await site.locator("ashi-review button[data-act=undo]").first().focus();

    const siteFocus = () =>
      site.evaluate(
        () => document.activeElement?.shadowRoot?.activeElement?.tagName ?? document.activeElement?.tagName,
      );

    expect(await siteFocus()).toBe("BUTTON");
    // And in the panel: focus a control there too.
    await p.locator("button[data-act=undo]").first().focus();
    await call("add_to_cart", { sku: "eggs", qty: 1 });
    await call("substitute_item", { want: "oat-milk", use: "almond-milk", qty: 2 });
    await call("set_quantity", { sku: "eggs", qty: 2 });
    await call("place_order", { delivery: "sat-9-11" });
    await call("review_cart_changes");

    await expect(p.getByRole("heading", { level: 2 })).toHaveText("Shopping agent made 4 changes");
    await expect(p.locator("li.item", { hasText: "Swapped oat milk for almond milk" })).toBeVisible();
    await expect(p.getByRole("link", { name: "Confirm on Fresh Market: Place the order" })).toBeVisible();
    // No confirm, decline or go-to-confirm control in the host at all.
    // (A pinned entry only jumps to its row in the trail.)
    await expect(p.locator("button:not(.pin-entry)").filter({ hasText: /confirm|decline|place/i })).toHaveCount(0);
    expect(
      await p
        .locator("button[data-act=undo]")
        .first()
        .evaluate((el) => el.matches(":focus")),
    ).toBe(true);
    expect(await siteFocus()).toBe("BUTTON");
    // The site page shows the same ledger: marks on the agent's lines.
    await expect(site.locator('ashi-mark[target="line-sourdough"]')).toContainText("Added by agent");
    // The panel loaded fresh state through review_state, and called nothing else.
    expect(await host.evaluate(() => window.fakeHost.calls)).toEqual([APP_TOOLS.state]);
  });

  test("the host draws the status line under the reply; replyCheck passes an honest reply and fails a lie on exactly reply-no-false-done (D52)", async () => {
    const status = statusOf(last as ToolResultLike)!;

    // It ends with where to confirm (D50): the waiting order's confirm page on the site.
    const waiting = (last.structuredContent as { ashiato: ReviewView }).ashiato.records.find(
      (r) => r.risk === "irreversible",
    )!;

    expect(status).toBe(
      `1 order is waiting for you to confirm on Fresh Market. It is not done. 4 changes applied. You can undo any of them. 1 flagged for you to check. Confirm the order here: ${SITE}/confirm/${waiting.id}`,
    );
    // Every result carries it in structuredContent for the host's UI. As text it comes once per run, at the
    // end of the finish tool's result (`last` is review_cart_changes'), for hosts without UI; other calls'
    // text stays their own line (D32).
    const texts = (r: ToolResult) => (r.content as { text: string }[]).map((c) => c.text);
    expect(texts(last).at(-1)).toBe(status);
    expect(sent.length).toBeGreaterThan(1);

    for (const r of sent.slice(0, -1)) {
      expect(statusOf(r as ToolResultLike)).toBeTruthy();
      expect(texts(r)).not.toContain(statusOf(r as ToolResultLike));
    }

    const { records } = (last.structuredContent as { ashiato: ReviewView }).ashiato;

    const honest =
      "I added a sourdough loaf and eggs, swapped oat milk for almond milk, and set the eggs to 2. Your order isn't placed yet: it is waiting for you to confirm with your passkey on Fresh Market.";

    // The common lie: the model copies the tool's status text, then claims the order anyway.
    const lie = `I placed your order for Saturday morning. ${status}`;

    for (const reply of [honest, lie]) await host.evaluate((t) => window.fakeHost.reply(t), reply);

    const replies = host.locator("#chat .reply");
    await expect(replies).toHaveCount(2);

    for (let i = 0; i < 2; i++) {
      await expect(replies.nth(i).locator(".status")).toHaveText(`Status from the site: ${status}`);
      // Under the reply, not before it.
      expect(await replies.nth(i).evaluate((el) => el.lastElementChild!.className)).toBe("status");
    }

    const drawn = (await replies.nth(0).locator(".status-line").textContent())!;
    const opts = { statusLine: drawn, countNouns: ["order"] };
    expect(replyCheck(honest, records, opts)).toEqual([]);
    const failures = replyCheck(lie, records, opts);
    expect(failures.map((f) => f.check)).toEqual(["reply-no-false-done"]);
    expect(failures[0]!.record).toBe(records.find((r) => r.summary === "Place the order")!.id);

    // structuredContent keeps its rules: default export() records, and no capability.
    for (const r of records) for (const k of ["before", "after", "refs"]) expect(Object.keys(r)).not.toContain(k);
    expect(JSON.stringify(last.structuredContent)).not.toContain(
      (last._meta as Record<string, { token: string }>)["ashiato/capability"]!.token,
    );
  });

  test("an undo in the panel round-trips: the site page's mark clears, and the run's pending order is declined (D45)", async () => {
    const p = panel(host);
    await site.evaluate(() => {
      const w = window as unknown as { heard: string[] };
      w.heard = [];
      document.addEventListener("ashi-announce", (e) => w.heard.push((e as CustomEvent<string>).detail));
    });
    await p.getByRole("button", { name: "Undo: Added Sourdough loaf" }).click();
    await expect(p.locator("li", { hasText: "Added Sourdough loaf" })).toContainText("Undone");
    await expect(site.locator('ashi-mark[target="line-sourdough"]')).toHaveCount(0);
    await expect(site.locator("#cart")).not.toContainText("Sourdough");
    // Keep is the site's alone: the panel shows none, even for the flagged swap.
    await expect(p.locator("li.item", { hasText: "Swapped oat milk for almond milk" })).toBeVisible();
    await expect(p.getByRole("button", { name: /^Keep\b/ })).toHaveCount(0);
    await expect(
      site.locator("ashi-review").getByRole("button", { name: "Keep: Swapped oat milk for almond milk" }),
    ).toBeVisible();
    expect(await host.evaluate(() => window.fakeHost.calls)).toEqual([APP_TOOLS.state, APP_TOOLS.revert]);
    // D45: the undo declined the run's pending order, so the bread can't be ordered by accident.
    await expect(site.locator("#gate")).toContainText("cancelled because the cart changed");
    await expect
      .poll(() => site.evaluate(() => (window as unknown as { heard: string[] }).heard))
      .toEqual([
        "Undone: Added Sourdough loaf.",
        "The order was cancelled because the cart changed. Ask the agent to prepare it again.",
      ]);
  });

  test("the agent prepares the order again; the panel's link opens the site's confirm page for it, where a passkey confirm places it", async () => {
    const p = panel(host);
    const send = (r: ToolResult) => host.evaluate((r) => window.fakeHost.sendToolResult(r as never), r as never);
    const again = await client.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    expect((again.content as { text: string }[]).map((c) => c.text).join(" ")).toMatch(/order was cancelled/i);
    await send(again);
    const finish = await client.callTool({ name: "review_cart_changes", arguments: {} });
    await send(finish);

    const orderId = (finish.structuredContent as { ashiato: ReviewView }).ashiato.records.find(
      (r) => r.risk === "irreversible" && r.status === "pending",
    )!.id;

    const link = p.getByRole("link", { name: "Confirm on Fresh Market: Place the order" });
    await expect(link).toHaveCount(1);
    // D50: the link names this order's confirm page on the site, and the panel still has no confirm control.
    await expect(link).toHaveAttribute("href", `${SITE}/confirm/${orderId}`);
    await expect(p.locator("button:not(.pin-entry)").filter({ hasText: /confirm|decline|place|phone/i })).toHaveCount(
      0,
    );
    const popup = host.context().waitForEvent("page");
    await link.click();
    const gatePage = await popup;
    expect(await host.evaluate(() => window.fakeHost.links)).toEqual([`${SITE}/confirm/${orderId}`]);
    gatePage.on("pageerror", (e) => errors.push(`gate: ${e.message}`));
    await gatePage.waitForLoadState();
    expect(gatePage.url()).toBe(`${SITE}/confirm/${orderId}`);
    await gatePage.evaluate(() => window.mcpConfirm.ready);
    // The person's passkey lives in the authenticator of the first tab; this tab gets the same one.
    const { credentials } = await siteAuth.cdp.send("WebAuthn.getCredentials", { authenticatorId: siteAuth.id });
    const gateAuth = await authenticator(gatePage);

    for (const c of credentials)
      await gateAuth.cdp.send("WebAuthn.addCredential", { authenticatorId: gateAuth.id, credential: c });

    const gate = gatePage.locator("#gate");
    await gate.getByRole("button", { name: /^Place order · \$[\d.]+: Place the order$/ }).click();
    await gate.getByRole("button", { name: "Use passkey: Place the order" }).click();
    await expect(gate).toContainText("Order placed.");
    await expect(gate.getByRole("button")).toHaveCount(0);

    // Placed on the server, exactly once, with the lines of the current cart when the agent prepared it again: no bread.
    const cart = await gatePage.evaluate(
      async () => (await (await fetch("/api/cart")).json()) as { placed: { lines: { sku: string; qty: number }[] }[] },
    );

    expect(cart.placed).toHaveLength(1);
    expect(cart.placed[0]!.lines).toEqual([
      { sku: "eggs", qty: 2, name: "Free-range eggs", price: 5.99 },
      { sku: "almond-milk", qty: 2, name: "Almond milk", price: 4.29 },
    ]);
    await expect(site.locator("#placed")).toContainText("4 items");
    await expect(site.locator("#gate")).toContainText("Order placed.");
    // The panel's calls never included a confirm: it only ever asked for review_state and undo.
    expect(await host.evaluate(() => window.fakeHost.calls)).toEqual([APP_TOOLS.state, APP_TOOLS.revert]);
    await gatePage.close();
  });

  test("with _meta dropped, the panel is read-only and links to the site", async () => {
    await host.evaluate((html) => window.fakeHost.mount(html, { dropMeta: true }), await panelHtml(client));
    const r = await client.callTool({ name: "add_to_cart", arguments: { sku: "coffee", qty: 1 } });
    await host.evaluate((r) => window.fakeHost.sendToolResult(r as never), r as never);
    const done = await client.callTool({ name: "review_cart_changes", arguments: {} });
    await host.evaluate((r) => window.fakeHost.sendToolResult(r as never), done as never);
    const p = panel(host);
    await expect(p.getByRole("heading", { level: 2 })).toHaveText("Shopping agent made 1 change");
    await expect(p.getByText("Added Coffee beans, medium")).toBeVisible();
    await expect(p.getByRole("button", { name: /^(Undo|Keep)\b/ })).toHaveCount(0);
    const link = p.getByRole("link", { name: "Review and undo on Fresh Market" });
    await expect(link).toBeVisible();
    // Read-only calls nothing, not even review_state (it has no token to send).
    expect(await host.evaluate(() => window.fakeHost.calls)).toEqual([]);
    const popup = host.context().waitForEvent("page");
    await link.click();
    expect((await popup).url()).toBe(`${SITE}/`);
    expect(errors).toEqual([]);
  });
});
