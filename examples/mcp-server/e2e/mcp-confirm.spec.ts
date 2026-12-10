// D50 (a): confirm anywhere. The agent prepares an order out of sight; the person sends the confirm
// link to their "phone" (the site's fake outbox, a file here), and a second browser context with its
// own passkey opens it and confirms. The link alone grants nothing, the frozen lines are placed
// exactly once even when both contexts try, and every other id gets text and no action.
// Runs after mcp-app.spec.ts (same server, one person) and before mcp-history.spec.ts.
import { readFile, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Browser, BrowserContext, CDPSession, Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { verifyRun } from "@ashiato/verify";
import { CATALOG } from "../src/store.ts";

const SITE = `http://localhost:${process.env.ASHIATO_MCP_PORT ?? 4311}`;
const PHONE_FILE = process.env.ASHIATO_MCP_PHONE_FILE!;

async function mcpAgent(): Promise<Client> {
  const client = new Client({ name: "e2e-confirm-agent", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), {
      authProvider: { token: async () => process.env.ASHIATO_MCP_TOKEN! },
    }),
  );

  return client;
}

/** The agent prepares an order and ends its run, out of sight. Returns the pending order's id. */
async function prepareOrder(client: Client): Promise<string> {
  await client.callTool({ name: "review_cart_changes", arguments: {} }); // end a run left going
  await client.callTool({ name: "add_to_cart", arguments: { sku: "yogurt", qty: 1 } }); // refused if already there: the cart is not empty either way
  await client.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
  const finish = await client.callTool({ name: "review_cart_changes", arguments: {} });

  const { records } = (
    finish.structuredContent as { ashiato: { records: { id: string; risk: string; status: string }[] } }
  ).ashiato;

  return records.filter((r) => r.risk === "irreversible" && r.status === "pending").at(-1)!.id;
}

type Device = { context: BrowserContext; page: Page; cdp: CDPSession; authenticator: string };

/**
 * A person's device: a context with its own virtual authenticator, signed in. `synced` is passkeys
 * another device of theirs already holds (a synced passkey); without it, this device makes its own.
 */
async function device(browser: Browser, name: string, synced?: object[]): Promise<Device> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", (e) => {
    throw new Error(`${name}: ${e.message}`);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");

  const { authenticatorId: authenticator } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await page.goto(SITE);
  await page.getByLabel("Sign-in code").fill(process.env.ASHIATO_MCP_SIGNIN_CODE!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForFunction(() => !!window.mcpSite?.remote);
  await page.evaluate(() => window.mcpSite.ready);

  if (synced) {
    for (const credential of synced)
      await cdp.send("WebAuthn.addCredential", { authenticatorId: authenticator, credential } as never);
  } else {
    // The shop page hides the form once the person has any passkey; this device makes one of its own anyway.
    await page.evaluate(() => {
      document.getElementById("passkey-form")!.hidden = false;
    });
    await page.getByLabel("Enrolment code").fill(process.env.ASHIATO_MCP_ENROL_CODE!);
    await page.getByRole("button", { name: "Create a passkey" }).click();
    await expect(page.locator("#passkey-status")).toHaveText("Passkey created. You can use it to confirm orders.");
  }

  return { context, page, cdp, authenticator };
}

const placed = (page: Page) =>
  page.evaluate(
    async () =>
      (
        (await (await fetch("/api/cart")).json()) as {
          placed: { recordId: string; lines: { sku: string; qty: number }[] }[];
        }
      ).placed,
  );

test.describe.serial("confirm anywhere, end to end", () => {
  let client: Client;
  let desk: Device;
  let phone: Device;

  test.beforeAll(async ({ browser }) => {
    client = await mcpAgent();
    await client.callTool({ name: "review_cart_changes", arguments: {} });
    await writeFile(PHONE_FILE, "");
    // The passkey is made before any run (enrolment is never open during one), on the desk; the phone has it synced.
    desk = await device(browser, "desk");
    const { credentials } = await desk.cdp.send("WebAuthn.getCredentials", { authenticatorId: desk.authenticator });
    phone = await device(browser, "phone", credentials);
  });
  test.afterAll(async () => {
    await client?.close();
    await desk?.context.close();
    await phone?.context.close();
  });

  test("the link alone shows nothing: signed out, the page asks for sign-in and holds no order", async ({
    browser,
  }) => {
    const id = await prepareOrder(client);
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${SITE}/confirm/${id}`);
    await page.evaluate(() => window.mcpConfirm.ready);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.locator("ashi-confirm")).toBeHidden();
    expect(await page.content()).not.toContain(id);
    expect(await page.locator("main").innerText()).not.toMatch(/\$\d|Place order|sourdough|yogurt/i);
    // And without the cookie the ledger answers nothing.
    expect(
      await page.evaluate(() => fetch("/ashiato/state", { headers: { "x-ashiato": "1" } }).then((r) => r.status)),
    ).toBe(403);
    await context.close();
  });

  test("Send to my phone writes the link to the outbox once; the phone confirms, and both devices trying places the order once", async () => {
    const id = await prepareOrder(client);
    await desk.page.goto(`${SITE}/confirm/${id}`);
    await desk.page.evaluate(() => window.mcpConfirm.ready);
    await expect(desk.page.locator("ashi-confirm")).toContainText("Your agent prepared this order");
    await desk.page.getByRole("button", { name: "Send to my phone" }).click();
    await expect(desk.page.locator("#send-status")).toHaveText("Sent. Open the link on your phone.");
    // The button is spent for this run, and the server refuses a second send whatever the page does.
    await expect(desk.page.getByRole("button", { name: "Send to my phone" })).toBeDisabled();

    const again = await desk.page.evaluate(async (path) => {
      const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });

      return { status: r.status, error: ((await r.json()) as { error: string }).error };
    }, `/api/confirm/${id}/send`);

    expect(again).toEqual({ status: 429, error: "A link is already being sent, or was sent, for this run." });

    const messages = (await readFile(PHONE_FILE, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { to: string; link: string; text: string });

    expect(messages).toHaveLength(1);
    expect(messages[0]!.link).toBe(`${SITE}/confirm/${id}`);
    expect(messages[0]!.text).toMatch(
      /^Fresh Market: your agent prepared an order for \$[\d.]+\. It is not placed yet\./,
    );

    // The phone opens the link it was sent. The link alone changes nothing.
    await phone.page.goto(messages[0]!.link);
    await phone.page.evaluate(() => window.mcpConfirm.ready);
    const before = (await placed(phone.page)).length;
    expect((await placed(phone.page)).some((o) => o.recordId === id)).toBe(false);

    // Both devices go for it at once.
    const go = async (page: Page) => {
      const gate = page.locator("ashi-confirm");
      await gate.getByRole("button", { name: /^Place order · \$[\d.]+: Place the order$/ }).click();
      // The other device may decide first, and this page then redraws as text: that is fine.
      await gate
        .getByRole("button", { name: "Use passkey: Place the order" })
        .click({ timeout: 8_000 })
        .catch(() => {});
    };

    await Promise.all([go(phone.page), go(desk.page)]);

    for (const p of [phone.page, desk.page])
      await expect(p.locator("ashi-confirm")).not.toContainText("Use passkey", { timeout: 15_000 });

    const orders = await placed(phone.page);
    expect(orders.filter((o) => o.recordId === id)).toHaveLength(1);
    expect(orders).toHaveLength(before + 1);

    // Each device ends on text, with no action left.
    for (const p of [phone.page, desk.page]) {
      await p.reload();
      await p.evaluate(() => window.mcpConfirm.ready);
      await expect(p.locator("ashi-confirm").getByRole("button")).toHaveCount(0);
      await expect(p.locator("#phone")).toBeHidden();
    }
  });

  test("the page lists each frozen line as text before the passkey control (D50 rule 2)", async () => {
    const id = await prepareOrder(client);
    await client.callTool({ name: "review_cart_changes", arguments: {} });
    await desk.page.goto(`${SITE}/confirm/${id}`);
    await desk.page.evaluate(() => window.mcpConfirm.ready);

    const frozen = await desk.page.evaluate(
      (i) => window.mcpConfirm.remote!.get(i)!.after as { lines: { sku: string; qty: number }[]; total: number },
      id,
    );

    const gate = desk.page.locator("ashi-confirm");
    const text = await gate.evaluate((el) => el.shadowRoot!.textContent!);
    const listed = await gate.getByRole("listitem").allTextContents();
    expect(listed).toHaveLength(frozen.lines.length);

    for (const l of frozen.lines) {
      const p = CATALOG[l.sku]!;
      expect(listed, l.sku).toContain(`${l.qty} × ${p.name} ($${(p.price * l.qty).toFixed(2)})`);
    }

    expect(text).toContain(`Total $${frozen.total.toFixed(2)}`);
    expect(text).toContain("Saturday 9–11am");

    // In reading order: the lines come before the buttons.
    const lineFirst = await gate.evaluate((el) => {
      const shadow = el.shadowRoot!;
      const lines = shadow.querySelector('[part~="items"]');
      const button = shadow.querySelector("button")!;

      return !!lines && !!(lines.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING);
    });

    expect(lineFirst).toBe(true);
    await gate.getByRole("button", { name: "Not now: Place the order" }).click();
    await expect(gate).toContainText("You declined.");
  });

  test("both devices' passkey prompts held, then released: both submit, exactly one order is placed, and the loser is told in text", async () => {
    const id = await prepareOrder(client);

    // The two virtual authenticators count signatures apart, as two copies of one key would; the site refuses a
    // counter that went backwards. Give both the highest count so the test measures the race, not that.
    const held = await Promise.all(
      [desk, phone].map(
        async (d) => (await d.cdp.send("WebAuthn.getCredentials", { authenticatorId: d.authenticator })).credentials,
      ),
    );

    const top = held.flat().reduce((a, c) => (c.signCount > a.signCount ? c : a));

    for (const d of [desk, phone]) {
      await d.cdp.send("WebAuthn.removeCredential", {
        authenticatorId: d.authenticator,
        credentialId: top.credentialId,
      });
      await d.cdp.send("WebAuthn.addCredential", { authenticatorId: d.authenticator, credential: top });
    }

    // Each device's passkey prompt waits until the test releases it.
    const hold = () => {
      const w = window as unknown as { asked: number; release: () => void };
      w.asked = 0;

      const gate = new Promise<void>((r) => {
        w.release = r;
      });

      const get = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = async (o) => {
        w.asked++;
        await gate;

        return get(o);
      };
    };

    const devices = [
      ["desk", desk],
      ["phone", phone],
    ] as const;

    const submitted: string[] = [];
    const challenged: string[] = [];

    for (const [name, d] of devices) {
      const p = d.page;
      await p.addInitScript(hold);
      p.on("request", (r) => {
        if (r.method() !== "POST") return;

        if (r.url().endsWith("/ashiato/confirm")) submitted.push(name);

        if (r.url().endsWith("/ashiato/challenge")) challenged.push(name);
      });
      await p.goto(`${SITE}/confirm/${id}`);
      await p.evaluate(() => window.mcpConfirm.ready);
      const gate = p.locator("ashi-confirm");
      await gate.getByRole("button", { name: /^Place order · \$[\d.]+: Place the order$/ }).click();
      await gate.getByRole("button", { name: "Use passkey: Place the order" }).click();
    }

    for (const [, d] of devices)
      await d.page.waitForFunction(() => (window as unknown as { asked: number }).asked === 1);
    const before = (await placed(desk.page)).length;
    // The ledger keeps one challenge per order (the newest), so the device that asked last holds the live one.
    // Release it first and let its answer arrive; then release the other, whose challenge is gone.
    const winner = devices.find(([n]) => n === challenged.at(-1))![1];
    const loser = devices.find(([n]) => n !== challenged.at(-1))![1];
    const release = (d: Device) => d.page.evaluate(() => (window as unknown as { release: () => void }).release());
    const answered = winner.page.waitForResponse((r) => r.url().endsWith("/ashiato/confirm"));
    await release(winner);
    await answered;
    await release(loser);

    for (const [, d] of devices)
      await expect(d.page.locator("ashi-confirm")).not.toContainText("Use passkey", { timeout: 15_000 });
    await expect.poll(() => [...submitted].sort(), { timeout: 15_000 }).toEqual(["desk", "phone"]);
    const orders = await placed(desk.page);
    expect(orders.filter((o) => o.recordId === id)).toHaveLength(1);
    expect(orders).toHaveLength(before + 1);
    // Both devices end on words that say what happened: the winner's order placed, the loser told it already was.
    await expect(winner.page.locator("ashi-confirm")).toContainText("Order placed.");
    await expect(loser.page.locator("ashi-confirm")).toContainText(/Order placed|isn't waiting|already|no longer/i, {
      timeout: 15_000,
    });
    expect(await loser.page.locator("ashi-confirm").getByRole("button").count()).toBe(0);
  });

  test("in the real panel, two waiting orders each link to their own confirm page, and the panel has no confirm control", async ({
    browser,
  }) => {
    const context = await browser.newContext();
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
    await host.goto(`http://localhost:${process.env.ASHIATO_MCP_HOST_PORT ?? 4312}`);
    await host.waitForFunction(() => "fakeHost" in window);
    await client.callTool({ name: "review_cart_changes", arguments: {} });
    await client.callTool({ name: "add_to_cart", arguments: { sku: "yogurt", qty: 1 } });
    await client.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    await client.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    const finish = await client.callTool({ name: "review_cart_changes", arguments: {} });

    const ids = (
      finish.structuredContent as { ashiato: { records: { id: string; risk: string; status: string }[] } }
    ).ashiato.records
      .filter((r) => r.risk === "irreversible" && r.status === "pending")
      .map((r) => r.id);

    expect(ids.length).toBeGreaterThanOrEqual(2);
    const html = ((await client.readResource({ uri: "ui://ashiato/review" })).contents[0] as { text: string }).text;
    await host.evaluate((h) => window.fakeHost.mount(h), html);
    await host.evaluate((r) => window.fakeHost.sendToolResult(r as never), finish as never);
    const panel = host.frameLocator("iframe");
    // Two rows with the same summary are told apart by number, in the order the agent made them.
    const links = panel.getByRole("link", { name: /^Confirm on Fresh Market: Place the order \(\d+\)$/ });
    await expect(links).toHaveCount(ids.length);
    expect(await links.evaluateAll((as) => as.map((a) => a.getAttribute("aria-label")))).toEqual(
      ids.map((_, i) => `Confirm on Fresh Market: Place the order (${i + 1})`),
    );
    const hrefs = await links.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    expect(hrefs).toEqual(ids.map((i) => `${SITE}/confirm/${i}`));
    // A pinned entry only jumps to its row in the trail; it is not an action.
    await expect(
      panel.locator("button:not(.pin-entry)").filter({ hasText: /confirm|decline|place|phone/i }),
    ).toHaveCount(0);

    const labels = await panel
      .locator("button:not(.pin-entry)")
      .evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label") ?? b.textContent ?? ""));

    expect(labels.filter((n) => /confirm|decline|place|phone/i.test(n))).toEqual([]);
    await context.close();

    // Leave nothing waiting for the next test.
    for (const id of ids) {
      await desk.page.goto(`${SITE}/confirm/${id}`);
      await desk.page.evaluate(() => window.mcpConfirm.ready);
      await desk.page.locator("ashi-confirm").getByRole("button", { name: "Not now: Place the order" }).click();
      await expect(desk.page.locator("ashi-confirm")).toContainText("You declined.");
    }
  });

  test("a failed session, connection or sign-in is said in text, never as 'nothing to confirm'", async ({
    browser,
  }) => {
    const NOTHING = "Nothing to confirm here";

    const open = async (setup: (p: Page) => Promise<void>, signedIn: boolean) => {
      const context = signedIn ? desk.context : await browser.newContext();
      const page = await context.newPage();
      await setup(page);
      await page.goto(`${SITE}/confirm/0000-not-an-order`);

      return page;
    };

    // The session check can't be reached.
    let page = await open(async (p) => {
      await p.route("**/api/session", (r) => r.abort());
    }, true);

    await expect(page.locator("#confirm-status")).toContainText("Couldn't reach Fresh Market");
    await expect(page.locator("#confirm-status")).toBeFocused();
    expect(await page.locator("main").innerText()).not.toContain(NOTHING);
    await page.close();
    // The ledger connection can't be made.
    page = await open(async (p) => {
      await p.route("**/ashiato/events", (r) => r.fulfill({ status: 500, body: "no" }));
    }, true);
    await expect(page.locator("#confirm-status")).toContainText("Couldn't load your orders", { timeout: 20_000 });
    expect(await page.locator("main").innerText()).not.toContain(NOTHING);
    await page.close();
    // The ledger refuses the person (a lapsed sign-in).
    page = await open(async (p) => {
      await p.route("**/ashiato/events", (r) => r.fulfill({ status: 403, body: "no" }));
    }, true);
    await expect(page.locator("#confirm-status")).toContainText("sign-in", { timeout: 20_000 });
    expect(await page.locator("main").innerText()).not.toContain(NOTHING);
    await page.close();

    // A truly empty ledger does say there is nothing here.
    const empty = {
      protocol: "0.1",
      epoch: "e",
      seq: 0,
      batch: null,
      records: [],
      summary: {
        applied: 0,
        reverted: 0,
        flagged: 0,
        reads: 0,
        pending: 0,
        confirmed: 0,
        declined: 0,
        failed: 0,
        expired: 0,
        total: 0,
        final: false,
      },
    };

    page = await open(async (p) => {
      await p.route("**/ashiato/events", (r) =>
        r.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: `retry: 60000\nevent: state\ndata: ${JSON.stringify(empty)}\n\n`,
        }),
      );
    }, true);
    await expect(page.locator("#nothing")).toBeVisible();
    await expect(page.locator("#nothing")).toContainText("nothing waiting for you at this link");
    await expect(page.locator("#phone")).toBeHidden();
    await page.close();
    // Sign-in: a network error, then a wrong code, are said in text, with focus on that text.
    page = await open(async (p) => {
      await p.route("**/signin", (r) => r.abort());
    }, false);
    await page.getByLabel("Sign-in code").fill("whatever");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#signin-status")).toContainText("Couldn't sign in: Couldn't reach Fresh Market");
    await expect(page.locator("#signin-status")).toBeFocused();
    await page.unroute("**/signin");
    await page.getByLabel("Sign-in code").fill("not-the-code");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#signin-status")).toContainText("isn't the sign-in code");
    await expect(page.locator("#signin-status")).toBeFocused();
    await expect(page.getByLabel("Sign-in code")).toHaveAttribute("aria-describedby", "signin-status");
    await page.context().close();
  });

  test("a failed send is said in text and can be retried; when the order is decided elsewhere, focus leaves the hidden phone section", async () => {
    const id = await prepareOrder(client);
    const page = await desk.context.newPage();
    await page.route("**/api/confirm/*/send", (r) => r.abort());
    await page.goto(`${SITE}/confirm/${id}`);
    await page.evaluate(() => window.mcpConfirm.ready);
    await page.getByRole("button", { name: "Send to my phone" }).click();
    await expect(page.locator("#send-status")).toContainText("Couldn't send: Couldn't reach Fresh Market");
    await expect(page.getByRole("button", { name: "Send to my phone" })).toBeEnabled();
    await page.unroute("**/api/confirm/*/send");
    await page.getByRole("button", { name: "Send to my phone" }).click();
    await expect(page.locator("#send-status")).toHaveText("Sent. Open the link on your phone.");
    await expect(page.locator("#send-status")).toBeFocused();
    // The phone declines the order: this page's phone section goes, and focus must not fall to the page body.
    await phone.page.goto(`${SITE}/confirm/${id}`);
    await phone.page.evaluate(() => window.mcpConfirm.ready);
    await phone.page.locator("ashi-confirm").getByRole("button", { name: "Not now: Place the order" }).click();
    await expect(page.locator("#phone")).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.id)).toMatch(/^(gate|confirm-title)$/);
    await page.close();
  });

  test("a decided, declined or unknown id is text only, with no action and no phone button", async () => {
    // Confirmed above: the same link now says it is done.
    const done = await prepareOrder(client);
    const declined = desk.page;
    await declined.goto(`${SITE}/confirm/${done}`);
    await declined.evaluate(() => window.mcpConfirm.ready);
    await declined.locator("ashi-confirm").getByRole("button", { name: "Not now: Place the order" }).click();
    await expect(declined.locator("ashi-confirm")).toContainText("You declined. The cart is still here.");
    await expect(declined.locator("ashi-confirm").getByRole("button")).toHaveCount(0);
    await expect(declined.locator("#phone")).toBeHidden();

    // Unknown, and someone else's (not in this person's ledger): the same words, with no action.
    await declined.goto(`${SITE}/confirm/0000-not-an-order`);
    await declined.evaluate(() => window.mcpConfirm.ready);
    const unknown = declined.locator("ashi-confirm");
    await expect(unknown).toContainText("Nothing to confirm here");
    await expect(unknown.getByRole("button")).toHaveCount(0);
    await expect(declined.locator("#phone")).toBeHidden();
    const words = await unknown.innerText();
    expect(words).not.toContain("0000-not-an-order");
  });

  test("the confirm page passes verifyRun's no-run mode, focus on load included", async () => {
    const id = await prepareOrder(client);

    for (const path of [`/confirm/${id}`, "/confirm/0000-not-an-order"]) {
      await phone.page.goto(`${SITE}${path}`);
      await phone.page.evaluate(() => window.mcpConfirm.ready);

      const report = await verifyRun(phone.page, {
        scope: phone.page.locator("main"),
        focus: phone.page.locator("#confirm-title"),
        // The page shows one record in `ashi-confirm`, no review rows: its text is checked above.
        records: async () => [],
        review: phone.page.locator("ashi-review"),
        settleMs: 800,
      });

      expect(report.failures, path).toEqual([]);
    }

    // Leave nothing pending for the next spec.
    await phone.page.goto(`${SITE}/confirm/${id}`);
    await phone.page.evaluate(() => window.mcpConfirm.ready);
    await phone.page.locator("ashi-confirm").getByRole("button", { name: "Not now: Place the order" }).click();
    await expect(phone.page.locator("ashi-confirm")).toContainText("You declined.");
  });
});
