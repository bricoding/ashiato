// D45 (B, 2026-11-25): undoing anything in a run declines that run's pending order, so nothing the
// person undid can be ordered by accident. The site does it after the undo settles (its `human`
// event); the agent prepares a new order from the current cart.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { listenAnnouncements } from "@ashiato/verify";

const CANCELLED = "The order was cancelled because the cart changed. Ask the agent to prepare it again.";

async function open(page: Page, url = "/") {
  await page.goto(url);
  await page.waitForFunction(() => "groceryExample" in window);

  if (url === "/")
    await page.waitForFunction(() =>
      window.groceryExample.records().some((r) => r.risk === "irreversible" && r.status === "pending"),
    );
}

const order = (page: Page) =>
  page.evaluate(() => window.groceryExample.records().find((r) => r.risk === "irreversible")!);

const review = (page: Page) => page.locator("ashi-review").first();

test("an undo after the order is pending declines the order, says so once, and leaves no way to confirm", async ({
  page,
}) => {
  await open(page);
  // The opening run's one summary has been said; from here, only the person's actions speak.
  await expect(page.locator("#sr-log li")).toHaveCount(1);
  const heard = await listenAnnouncements(page);
  await review(page).getByRole("button", { name: "Undo: Added Sourdough loaf" }).click();
  await expect.poll(async () => (await order(page)).status).toBe("declined");
  await expect.poll(heard).toEqual(["Undone: Added Sourdough loaf.", CANCELLED]);
  // No passkey step for a declined order: ashi-confirm shows the outcome only.
  await expect(page.locator("#gate").getByRole("button", { name: /Place order/ })).toHaveCount(0);

  const challenged = await page.evaluate(
    (id) => window.groceryExample.ledger!().challenge(id).ok,
    (await order(page)).id,
  );

  expect(challenged).toBe(false);
  // The agent is told the order is declined, not done.
  expect(await page.evaluate(() => window.groceryExample.agentText())).toMatch(/declined/);
});

test("Undo all declines the pending order too", async ({ page }) => {
  await open(page);
  const heard = await listenAnnouncements(page);
  await review(page)
    .getByRole("button", { name: /^Undo all \d+ changes$/ })
    .click();
  await expect.poll(async () => (await order(page)).status).toBe("declined");
  await expect.poll(heard).toHaveLength(2);
  expect((await heard())[1]).toBe(CANCELLED);
});

test("an undo in a run with no pending order changes nothing else; the earlier run's order was cancelled by that run's cart changes (finding M)", async ({
  page,
}) => {
  await open(page);
  const first = await order(page);

  const result = await page.evaluate(async () => {
    const l = window.groceryExample.ledger!();
    l.startBatch("Top up", { kind: "agent", name: "Shopping agent", via: "webmcp" });

    const a = await l.record({
      action: "cart.add",
      target: { id: "line-x1", label: "X1" },
      before: { sku: "x1", qty: 0 },
      after: { sku: "x1", qty: 1 },
      summary: "Added X1",
    });

    const b = await l.record({
      action: "cart.add",
      target: { id: "line-x2", label: "X2" },
      before: { sku: "x2", qty: 0 },
      after: { sku: "x2", qty: 1 },
      summary: "Added X2",
    });

    l.endBatch();
    await l.revert(a.id);
    await new Promise((r) => setTimeout(r, 50));

    return { a: l.get(a.id)!.status, b: l.get(b.id)!.status };
  });

  expect(result).toEqual({ a: "reverted", b: "applied" });
  expect(await page.evaluate((id) => window.groceryExample.ledger!().get(id)!.status, first.id)).toBe("declined");
});
