// The grocery story in a framework app: @ashiato/verify, the passkey gate, and framework re-renders
// around ashi-mark's light-DOM badge (D30). Each example's test/verify.spec.ts calls frameworkSpecs().
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { listenAnnouncements, verifyRun } from "@ashiato/verify";
import type {} from "../src/site.ts"; // window.ashiatoExample

async function open(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => "ashiatoExample" in window);
}

const records = (page: Page) => page.evaluate(() => window.ashiatoExample.records());
const order = async (page: Page) => (await records(page)).find((r) => r.risk === "irreversible");

const placed = (page: Page) =>
  page.evaluate(
    async () =>
      (
        (await (await fetch("/api/session", { method: "POST" })).json()) as {
          placed: { lines: { qty: number; name: string; price: number }[]; total: number }[];
        }
      ).placed,
  );

/** Runs the story and waits for its one announcement. */
async function runStory(page: Page) {
  const heard = await listenAnnouncements(page);
  await page.evaluate(() => window.ashiatoExample.run());
  await expect.poll(heard).toHaveLength(1);

  return heard;
}

/** A virtual platform authenticator with user verification, and a passkey enrolled with the dev server's code. */
async function enrol(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.getByLabel("Enrolment code").fill(process.env.ASHIATO_GROCERY_ENROL_CODE!);
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.locator("#passkey-status")).toHaveText("Passkey created. You can use it to confirm orders.");
}

/** The person opens the gate's verify step and uses their passkey. */
async function useGate(page: Page) {
  const gate = page.locator("#gate");
  await gate.getByRole("button", { name: /^Place order · \$[\d.]+: Place the order$/ }).click();
  await gate.getByRole("button", { name: "Use passkey: Place the order" }).click();
}

/** Every ashi-mark: its badge count, and whether the badge is its last element child. */
const badges = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("ashi-mark")].map((m) => ({
      target: m.getAttribute("target"),
      badges: m.querySelectorAll(":scope > .ashi-mark-badge").length,
      last: m.lastElementChild?.classList.contains("ashi-mark-badge") ?? false,
    })),
  );

/** Registers the shared tests. `framework` names the example in test titles. */
export function frameworkSpecs(framework: string): void {
  const errors = new WeakMap<Page, string[]>();
  /** Console errors a test causes on purpose (a refused or dropped request), matched and allowed once each. */
  const allowed = new WeakMap<Page, RegExp[]>();
  test.beforeEach(({ page }) => {
    const seen: string[] = [];
    errors.set(page, seen);
    allowed.set(page, []);
    page.on("pageerror", (e) => seen.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") seen.push(m.text());
    });
  });
  test.afterEach(({ page }) => {
    const left = [...errors.get(page)!];

    for (const re of allowed.get(page)!) {
      const i = left.findIndex((e) => re.test(e));

      if (i >= 0) left.splice(i, 1);
    }

    expect(left, "page errors and console errors").toEqual([]);
  });
  const allow = (page: Page, re: RegExp) => allowed.get(page)!.push(re);

  test.describe(framework, () => {
    test("the scripted run passes @ashiato/verify", async ({ page }) => {
      await open(page);

      const { failures, records, heard } = await verifyRun(page, {
        scope: page.locator("main"),
        person: page.locator("#run"),
        run: () => page.evaluate(() => window.ashiatoExample.run()),
        records: () => page.evaluate(() => window.ashiatoExample.records()),
        review: page.locator("ashi-review"),
        provenance: /by agent/,
      });

      expect(failures).toEqual([]);
      expect(records.filter((r) => r.status === "applied")).toHaveLength(8);
      expect(heard).toEqual([
        "Shopping agent made 8 changes to your cart. 1 needs your review. Checkout is waiting for you.",
      ]);
      // The announcement reached the app through a plain event listener on ashi-announcer.
      await expect(page.locator("#sr-log")).toContainText("Shopping agent made 8 changes");
    });

    test("the Run button keeps focus once it has started the run, and ignores a second press", async ({ page }) => {
      await open(page);
      const run = page.getByRole("button", { name: "Run the agent" });
      const heard = await listenAnnouncements(page);
      await run.focus();
      await page.keyboard.press("Enter");
      await expect.poll(heard).toHaveLength(1);
      await expect(run).toBeFocused();
      await expect(run).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Enter");
      await run.dispatchEvent("click"); // Playwright won't click an aria-disabled button; a person still can
      await page.waitForTimeout(1000);
      expect(await heard()).toHaveLength(1);
      expect((await records(page)).filter((r) => r.status === "applied")).toHaveLength(8);
    });

    test("a person creates a passkey and places the order; a retry after a lost answer places it once", async ({
      page,
    }) => {
      await open(page);
      await runStory(page);
      await enrol(page);

      const shown = await page.locator('#gate [part~="summary"]').textContent();
      const listed = await page.locator("#gate").getByRole("listitem").allTextContents();
      // The server places the order, but its answer never reaches the page: the record fails.
      allow(page, /Failed to load resource/);
      let dropped = 0;
      await page.route("**/api/order", async (route) => {
        if (dropped++) return route.continue();
        await route.fetch();
        await route.abort("failed");
      });
      await useGate(page);
      const gate = page.locator("#gate");
      await expect(gate).toContainText("That didn't go through");
      expect((await order(page))?.status).toBe("failed");
      expect(await placed(page)).toHaveLength(1);
      // Every line the server placed was listed, with its price, before the passkey.
      const [one] = await placed(page);
      expect(one!.lines.length).toBeGreaterThan(1);
      expect(listed).toHaveLength(one!.lines.length);

      for (const l of one!.lines) expect(listed).toContain(`${l.qty} × ${l.name} ($${(l.price * l.qty).toFixed(2)})`);
      expect(shown).toContain(`Total $${one!.total.toFixed(2)}`);

      // The person tries again with a new passkey assertion: the server answers placed and places nothing new.
      await useGate(page);
      await expect(gate).toContainText("Order placed.");
      expect((await order(page))?.status).toBe("confirmed");
      expect(dropped).toBe(2);
      expect(await placed(page)).toHaveLength(1);
    });

    test("/api/order without a verified assertion is refused, and the agent's order stays pending", async ({
      page,
    }) => {
      await open(page);
      await runStory(page);
      await enrol(page);
      allow(page, /Failed to load resource: .*403/);
      const pending = (await order(page))!;
      expect(pending.status).toBe("pending");

      const res = await page.evaluate(async (id) => {
        const r = await fetch("/api/order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ recordId: id }),
        });

        return r.status;
      }, pending.id);

      expect(res).toBe(403);
      // The agent asking again changes nothing either.
      expect(await page.evaluate(() => window.ashiatoExample.call("review_cart_changes"))).toContain(
        "Do not report this as done.",
      );
      expect((await order(page))?.status).toBe("pending");
      expect(await placed(page)).toHaveLength(0);
    });

    // D45 (B, 2026-11-25): undoing anything in a run declines that run's pending order.
    test("an undo after the order is pending declines it, says why, and tells the agent to prepare it again", async ({
      page,
    }) => {
      await open(page);
      await runStory(page);
      const heard = await listenAnnouncements(page);
      const review = page.locator("ashi-review");
      await review.getByRole("button", { name: "Undo: Added Sourdough loaf" }).click();
      await expect.poll(async () => (await order(page))?.status).toBe("declined");
      await expect
        .poll(heard)
        .toEqual([
          "Undone: Added Sourdough loaf.",
          "The order was cancelled because the cart changed. Ask the agent to prepare it again.",
        ]);
      await expect(page.locator("#gate").getByRole("button", { name: /Place order/ })).toHaveCount(0);
      // The agent's next tool result says so, once.
      const next = await page.evaluate(() => window.ashiatoExample.call("get_order_history"));
      expect(next).toMatch(/order was cancelled.*place_order/i);
      expect(await page.evaluate(() => window.ashiatoExample.call("get_order_history"))).not.toMatch(
        /order was cancelled/i,
      );
    });

    test("Undo all declines the pending order too", async ({ page }) => {
      await open(page);
      await runStory(page);
      await page
        .locator("ashi-review")
        .getByRole("button", { name: /^Undo all \d+ changes$/ })
        .click();
      await expect.poll(async () => (await order(page))?.status).toBe("declined");
    });

    test("an undo in a run with no pending order changes nothing else", async ({ page }) => {
      await open(page);
      // The bridge starts a run for these calls; it has no order.
      await page.evaluate(() => window.ashiatoExample.call("add_to_cart", { sku: "bananas", qty: 1 }));
      await page.evaluate(() => window.ashiatoExample.call("add_to_cart", { sku: "coffee", qty: 1 }));
      await page.evaluate(() => window.ashiatoExample.call("review_cart_changes"));
      const review = page.locator("ashi-review");
      await review.getByRole("button", { name: "Undo: Added Bananas" }).click();
      await expect
        .poll(async () => (await records(page)).find((r) => r.summary === "Added Bananas")?.status)
        .toBe("reverted");
      expect((await records(page)).map((r) => r.status)).toEqual(["reverted", "applied"]);
    });

    test("framework re-renders keep each mark's badge as its last child", async ({ page }) => {
      await open(page);
      await runStory(page);
      const cart = page.locator("#cart-list");

      // A framework-only change (no ledger change) re-renders every marked line: the badge node survives.
      const eggs = cart.locator('ashi-mark[target="line-eggs"]');
      const badge = await eggs.locator(".ashi-mark-badge").elementHandle();
      await expect(eggs).not.toContainText("each");
      await page.getByLabel("Show unit prices").check();
      await expect(eggs).toContainText("$5.99 each");
      expect(
        await badge!.evaluate((b) => b.isConnected && b.parentElement?.lastElementChild === b && b.textContent),
      ).toBe("Added by agent · quantity changed");
      await page.getByLabel("Show unit prices").uncheck();
      await expect(eggs).not.toContainText("each");
      expect(await badge!.evaluate((b) => b.isConnected && b.parentElement?.lastElementChild === b)).toBe(true);

      // The person removes a line (undo in ashi-review): the framework unmounts it, badge and all.
      const review = page.locator("ashi-review");
      await review.getByRole("button", { name: "Undo: Added Sourdough loaf" }).click();
      await expect(cart.locator('ashi-mark[target="line-sourdough"]')).toHaveCount(0);

      // A quantity change in a new run (the bridge starts it): the framework re-renders the text inside the mark.
      expect(
        await page.evaluate(() => window.ashiatoExample.call("set_quantity", { sku: "yogurt", qty: 3 })),
      ).not.toContain("Nothing was changed");
      await expect(cart.locator('ashi-mark[target="line-yogurt"]')).toContainText("3 × tub");
      await expect(cart.locator('ashi-mark[target="line-yogurt"] .ashi-mark-badge')).toHaveText(
        "Quantity changed by agent",
      );

      // The agent adds the line again: the framework mounts a new line, and its mark draws the badge.
      await page.evaluate(async () => {
        await window.ashiatoExample.call("add_to_cart", { sku: "sourdough", qty: 1 });
        await window.ashiatoExample.call("review_cart_changes");
      });
      await expect(cart.locator('ashi-mark[target="line-sourdough"] .ashi-mark-badge')).toHaveText("Added by agent");
      await expect(cart.locator('ashi-mark[target="line-sourdough"]')).toContainText("1 × loaf");

      // Marks show the latest run, so only its two lines have a badge, each once and last.
      const all = await badges(page);
      expect(all).toHaveLength(7);
      expect(
        all
          .filter((m) => m.badges)
          .map((m) => m.target)
          .sort(),
      ).toEqual(["line-sourdough", "line-yogurt"]);

      for (const m of all)
        expect(m, m.target ?? "").toMatchObject(m.badges ? { badges: 1, last: true } : { badges: 0 });
    });
  });
}
