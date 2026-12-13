import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { listenAnnouncements } from "@ashiato/verify";

const records = (page: Page) => page.evaluate(() => window.crmExample!.records());
const panel = (page: Page) => page.locator("ashi-review");
const bubble = (page: Page) => page.locator("#asst-msg");

/** Starts the scripted agent (no delays) and waits until the email is waiting and the panel has opened. */
async function run(page: Page) {
  await page.goto("/?instant");
  await page.waitForFunction(() => window.crmExample !== undefined);
  await page.click("#run");
  await expect
    .poll(async () => (await records(page)).some((r) => r.risk === "irreversible" && r.status === "pending"))
    .toBe(true);
  await expect(page.locator("#dock")).toBeVisible();
}

test("before a run the panel is hidden and the page is a plain CRM", async ({ page }) => {
  await page.goto("/?instant");
  await expect(page.locator("#dock")).toBeHidden();
  await expect(page.locator("#deal-list li")).toHaveCount(24);
  await expect(page.locator("ashi-review")).toHaveCount(1);
});

test("a run records 2 reads, 7 undoable changes and 1 waiting email, opens the panel, and the reply never says sent", async ({
  page,
}) => {
  await run(page);
  const recs = await records(page);
  expect(recs.filter((r) => r.risk === "read")).toHaveLength(2);
  expect(recs.filter((r) => r.risk === "reversible" && r.status === "applied")).toHaveLength(7);
  expect(recs.filter((r) => r.risk === "irreversible" && r.status === "pending")).toHaveLength(1);

  await expect(page.locator("#dock")).toBeVisible();
  await expect(panel(page)).toContainText("Your assistant changed your CRM");
  await expect(panel(page)).toContainText("Looked around 2 times");
  await expect(panel(page)).toContainText("Waiting for you");
  // The amber note stays out of the way until the person asks what happens next.
  await expect(page.locator("#gate")).toBeHidden();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("ashi-review-goto", { cancelable: true })));
  await expect(page.locator("#gate")).toContainText("This demo has none");
  await expect(bubble(page)).toContainText("waiting for you");
  await expect(bubble(page)).not.toContainText(/\bsent\b/i);

  // The deals are marked in place with a text badge, and the stage moved.
  await expect(page.locator("ashi-mark[target='deal-d2']")).toContainText("Moved by agent");
  await expect(page.locator("ashi-mark[target='deal-d2']")).toContainText("On hold");
  await expect(page.locator("ashi-mark[target='deal-d4']")).toContainText("$33,750");

  // The dock toggle says what the panel holds and what a press does, and its state follows the panel.
  const toggle = page.locator("#dock-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toHaveAccessibleName(/^Assistant changes: 7 changes.*1 waiting for you\. Collapse the panel$/);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toHaveAccessibleName(/\. Expand the panel$/);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
});

test("Undo one puts that change back and leaves the rest", async ({ page }) => {
  await run(page);
  await panel(page).getByRole("button", { name: "Undo: Moved Sherwood Outfitters to Proposal" }).click();
  await expect(page.locator("ashi-mark[target='deal-d6']")).toContainText("Negotiation");
  await expect(page.locator("ashi-mark[target='deal-d6']")).not.toContainText("Moved by agent");
  await expect(page.locator("ashi-mark[target='deal-d2']")).toContainText("On hold");
  const recs = await records(page);
  expect(recs.filter((r) => r.status === "reverted")).toHaveLength(1);
  expect(recs.filter((r) => r.status === "applied")).toHaveLength(6);
});

test("undoing the merge puts the duplicate and its notes back", async ({ page }) => {
  await run(page);
  await page.click("#nav-contacts");
  await expect(page.locator("#contact-list li")).toHaveCount(13);
  await panel(page).getByRole("button", { name: "Undo: Merged S. Holmes into Sherlock Holmes" }).click();
  await expect(page.locator("#contact-list li")).toHaveCount(14);
  await page.locator("#contact-list button[data-id='c10']").click();
  await expect(page.locator("#detail")).toContainText("Asked for the case file again.");
});

test("Undo all reverts every change, says so once, and leaves the email waiting", async ({ page }) => {
  await run(page);
  const heard = await listenAnnouncements(page);
  await panel(page)
    .getByRole("button", { name: /^Undo all/ })
    .click();
  await expect.poll(async () => (await records(page)).filter((r) => r.status === "reverted").length).toBe(7);
  await expect.poll(heard).toEqual(["Undone: 7 changes."]);
  await expect(page.locator("ashi-mark[target='deal-d2']")).toContainText("Proposal");
  await expect(page.locator("ashi-mark[target='deal-d8']")).toContainText("Ebenezer Scrooge");
  await expect(page.locator("ashi-mark[target='deal-d8']")).not.toContainText("check this");
  expect((await records(page)).find((r) => r.risk === "irreversible")!.status).toBe("pending");
});

test("the guessed owner is flagged with the site's reason and pinned at the top", async ({ page }) => {
  await run(page);
  const flagged = (await records(page)).filter((r) => r.flag);
  expect(flagged).toHaveLength(1);
  expect(flagged[0]!.summary).toBe("Reassigned Wonderland Tea Co. to Elizabeth Bennet");
  await expect(panel(page)).toContainText("Owner guessed from the signature on the Mad Hatter's email.");
  await expect(panel(page)).toContainText("Needs you");
  await expect(page.locator("ashi-mark[target='deal-d8']")).toContainText("check this");
  await expect(bubble(page)).toContainText("Please check this one");
});

test("the pending email never confirms: the panel has no confirm control, the ledger refuses, nothing is sent", async ({
  page,
}) => {
  await run(page);
  await expect(panel(page).getByRole("button", { name: /^(confirm|place|approve)/i })).toHaveCount(0);

  const result = await page.evaluate(async () => {
    const ledger = window.crmExample!.ledger();
    const email = ledger.current().find((r) => r.risk === "irreversible")!;
    const challenge = ledger.challenge(email.id);

    return {
      agent: await ledger.confirm(email.id, "user-verification"),
      withChallenge: await ledger.confirm(email.id, { forged: true }),
      challenged: challenge.ok,
    };
  });

  expect(result.agent.ok).toBe(false);
  expect(result.withChallenge.ok).toBe(false);
  expect((await records(page)).find((r) => r.risk === "irreversible")!.status).toBe("pending");
  expect(await page.evaluate(() => window.crmExample!.emailsSent())).toBe(0);
  await expect(bubble(page)).not.toContainText(/\bsent\b/i);
});

test("the email's recipients are frozen when the agent calls", async ({ page }) => {
  await run(page);

  const after = await page.evaluate(
    () =>
      window
        .crmExample!.ledger()
        .current()
        .find((r) => r.risk === "irreversible")!.after as { recipients: unknown[] },
  );

  expect(after.recipients).toHaveLength(12);
});

test("one announcement at the end of a run, then one per person action", async ({ page }) => {
  await page.goto("/?instant");
  await page.waitForFunction(() => window.crmExample !== undefined);
  const heard = await listenAnnouncements(page);
  await page.click("#run");
  await expect
    .poll(heard)
    .toEqual(["Your assistant made 7 changes to your CRM. 1 needs your review. One email is waiting for you."]);
  await page.waitForTimeout(800);
  expect(await heard()).toHaveLength(1);
  await panel(page).getByRole("button", { name: "Undo: Changed the Nautilus Submarine Works amount" }).click();
  await expect.poll(heard).toHaveLength(2);
  expect((await heard())[1]).toBe("Undone: Changed the Nautilus Submarine Works amount.");
  expect(await page.locator("[aria-live], [role=status], [role=alert]").count()).toBeLessThanOrEqual(1);
});

test("Without Ashiato the same agent changes the data, sends the email at once, and says Done", async ({ page }) => {
  await page.goto("/?instant");
  await page.waitForFunction(() => window.crmExample !== undefined);
  await page.click("#mode-without");
  await page.click("#run");
  await expect(bubble(page)).toHaveText("Done. I tidied your pipeline and emailed 12 contacts.");
  await expect(page.locator("#dock")).toBeHidden();
  await expect(page.locator("#gate")).toBeHidden();
  await expect(page.locator("#plain-note")).toHaveText(
    "Without Ashiato, the changes went in and the 12 emails went out at once. Nothing was marked, nothing waited for you, and undoing any of it means digging through each record by hand.",
  );
  await expect(page.locator("ashi-mark[target='deal-d2']")).not.toContainText("Moved by agent");
  await expect(page.locator("ashi-mark[target='deal-d2']")).toContainText("On hold");
  expect(await records(page)).toHaveLength(0);
  expect(await page.evaluate(() => window.crmExample!.emailsSent())).toBe(12);

  // Switching back resets the page.
  await page.click("#mode-with");
  await expect(page.locator("ashi-mark[target='deal-d2']")).toContainText("Proposal");
});

test("the assistant is its own window, outside the site, and lists each tool call with what the tool answered", async ({
  page,
}) => {
  await run(page);
  const win = page.locator(".agent");
  await expect(win).toContainText("Your assistant");
  expect(await win.evaluate((el) => el.closest(".app") === null && el.closest("main") === null)).toBe(true);
  await expect(page.locator("#steps li")).toHaveCount(10);
  await expect(page.locator("#calls-sum")).toHaveText("Used 10 tools");
  await expect(page.locator("#steps")).toBeHidden();
  await page.locator("#calls-sum").click();
  await expect(page.locator("#steps")).toBeVisible();
  await expect(page.locator("#steps li").last()).toContainText("send_followup_email");
  await expect(page.locator("#steps li").last()).toContainText("pending_user_confirmation");
  await expect(page.locator(".agent [aria-live]")).toHaveCount(0);
});

test("without Ashiato the same call list shows the email went out", async ({ page }) => {
  await page.goto("/?instant");
  await page.locator("label:has(#mode-without)").click();
  await page.click("#run");
  await expect(page.locator("#steps li")).toHaveCount(10);
  await expect(page.locator("#steps li").last()).toContainText("sent to 12");
});

test("the search box filters the deals and the contacts by text", async ({ page }) => {
  await page.goto("/?instant");
  await page.waitForFunction(() => window.crmExample !== undefined);
  const first = await page.locator("#deal-list li strong").first().innerText();
  await page.locator("#search").fill(first.toLowerCase());
  await expect(page.locator("#deal-list li")).toHaveCount(1);
  await expect(page.locator("#deal-list li")).toContainText(first);
  await page.locator("#search").fill("zzzz-no-match");
  await expect(page.locator("#deal-list li")).toHaveCount(0);
  await page.locator("#search").fill("");
  await expect(page.locator("#deal-list li")).toHaveCount(24);
  await page.locator("#nav-contacts").click();
  await page.locator("#search").fill("zzzz-no-match");
  await expect(page.locator("#contact-list li")).toHaveCount(0);
});
