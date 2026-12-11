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

test("wide: the side panel collapses sideways to a slim tab with the count, and opens again", async ({ page }) => {
  await run(page);
  const toggle = page.locator("#dock-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toHaveAttribute("aria-label", /7 changes, 1 to check, 1 waiting for you/);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(panel(page)).toBeHidden();
  await expect.poll(async () => (await page.locator("#dock").boundingBox())!.width).toBeLessThan(60);
  await expect(page.locator("#dock-count")).toHaveText("2");
  await toggle.click();
  await expect(panel(page)).toBeVisible();
});

test("narrow: after a run the dock stays folded, with the counts in its name, and opens as a short sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await run(page);
  await expect(panel(page)).toHaveAttribute("folded", "");
  const fold = panel(page).locator("button[aria-expanded]").first();
  await expect(fold).toHaveAttribute(
    "aria-label",
    "Your assistant's changes: 7 changes, 1 to check, 1 waiting for you",
  );
  await fold.click();
  await expect(panel(page)).not.toHaveAttribute("folded", "");
  expect((await page.locator("ashi-review").boundingBox())!.height).toBeLessThan(700 * 0.6);
});

test("the page and the panel share one dark theme", async ({ page }) => {
  await run(page);

  const lum = (c: string) => {
    const [r, g, b] = c.match(/\d+/g)!.map(Number) as [number, number, number];

    return (r + g + b) / 3;
  };

  const bg = await page.evaluate(() => {
    const panelEl = document.querySelector("ashi-review")!.shadowRoot!.querySelector("[part=panel]")!;

    return {
      panel: getComputedStyle(panelEl).backgroundColor,
      side: getComputedStyle(document.querySelector(".side")!).backgroundColor,
      page: getComputedStyle(document.body).backgroundColor,
    };
  });

  for (const c of Object.values(bg)) expect(lum(c)).toBeLessThan(40);
});

test("each tag shows the icon for its kind of change, and only the flagged one the diamond", async ({ page }) => {
  await run(page);

  const tag = (target: string) =>
    page.evaluate((t) => {
      const mark = document.querySelector(`ashi-mark[target='${t}']`)!;
      const badge = mark.querySelector(".ashi-mark-badge");

      return {
        kind: mark.getAttribute("data-kind"),
        text: badge?.textContent,
        icon: badge ? getComputedStyle(badge, "::before").maskImage.startsWith("url(") : false,
      };
    }, target);

  expect(await tag("deal-d2")).toEqual({ kind: "move", text: "Moved by agent", icon: true });
  expect(await tag("deal-d4")).toEqual({ kind: "amount", text: "Re-priced by agent", icon: true });
  expect(await tag("deal-d8")).toEqual({ kind: "owner", text: "Reassigned · check this", icon: false });
  await panel(page).getByRole("button", { name: "Undo: Moved Sherwood Outfitters to Proposal" }).click();
  await expect.poll(async () => await tag("deal-d6")).toEqual({ kind: "", text: undefined, icon: false });
});

test("the panel shows the same icons as the table, and a lock for the email that waits", async ({ page }) => {
  await run(page);

  const images = () =>
    panel(page).evaluate((el) => {
      const of = (selector: string, pseudo?: string) =>
        getComputedStyle(el.shadowRoot!.querySelector(selector)!, pseudo).backgroundImage.startsWith("url(");

      return {
        move: of("[part~=change-crm-move]", "::before"),
        flagged: of("[part~=item-flagged]", "::before"),
        gate: of("[part~=item-gate]", "::before"),
        pinned: of("[part~=pin-gate]"),
      };
    });

  expect(await images()).toEqual({ move: true, flagged: false, gate: true, pinned: true });

  // The waiting step's note and button sit under its words, never over them.
  const gap = await panel(page).evaluate((el) => {
    const row = el.shadowRoot!.querySelector("[part~=item-gate]")!;
    const words = row.querySelector(".body")!.getBoundingClientRect();

    return row.querySelector("[part~=action]")!.getBoundingClientRect().top - words.bottom;
  });

  expect(gap).toBeGreaterThanOrEqual(0);
});

test("the assistant's bar covers no focused row and leaves the panel clear", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await run(page);
  const bar = (await page.locator("#agent").boundingBox())!;
  const dock = (await page.locator("#dock").boundingBox())!;
  expect(bar.x + bar.width).toBeLessThanOrEqual(dock.x);

  await page.locator("#nav-contacts").click();
  await page.locator("#contact-list button").last().focus();
  const row = (await page.locator("#contact-list button").last().boundingBox())!;
  expect(row.y + row.height).toBeLessThanOrEqual((await page.locator("#agent").boundingBox())!.y);
});

test("at 1280 wide the panel is a column beside the table, so nothing is covered, and folding gives the width back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await run(page);

  const edges = () =>
    page.evaluate(() => {
      const dock = document.getElementById("dock")!.getBoundingClientRect();

      const rows = [...document.querySelectorAll("#deal-list .row:not(.head)")].map(
        (r) => r.getBoundingClientRect().right,
      );

      return {
        tableRight: Math.max(...rows),
        dockLeft: dock.left,
        dockWidth: dock.width,
        position: getComputedStyle(document.getElementById("dock")!).position,
      };
    });

  const open = await edges();
  expect(open.position).toBe("sticky");
  expect(open.tableRight).toBeLessThanOrEqual(open.dockLeft);
  expect(open.dockWidth).toBeGreaterThan(300);
  await page.locator("#dock-toggle").click();
  await expect(page.locator("#dock")).toHaveAttribute("data-collapsed", "");
  await expect.poll(async () => (await edges()).dockWidth).toBeLessThan(open.dockWidth);
  // The width eases over 0.2s, so wait for the table to get there rather than reading it once.
  await expect.poll(async () => (await edges()).tableRight).toBeGreaterThan(open.tableRight + 100);
});

test("below 900px wide the panel is the bottom dock", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await run(page);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById("dock")!).position)).toBe("fixed");
});

test("the reply is one voice in the first person, has no stray capital after a colon, and the note names the daylight", async ({
  page,
}) => {
  await run(page);
  const said = (await bubble(page).innerText()).trim();
  expect(said).toBe(
    "I made 7 changes to your pipeline. Please check this one: “Reassigned Wonderland Tea Co. to Elizabeth Bennet”. The follow-up email is waiting for you.",
  );
  expect(said).not.toMatch(/: [A-Z]/);
  expect(said).not.toMatch(/\bthe agent\b/i);
  await page.click("#nav-contacts");
  await expect(page.locator("#detail")).toContainText("(daylight)");
});

test("each tag sits inside the row it labels, on the same line as the deal name at 1280", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await run(page);

  const geo = await page.evaluate(() => {
    const mark = document.querySelector("ashi-mark[target='deal-d2']")!;
    const badge = mark.querySelector(".ashi-mark-badge")!.getBoundingClientRect();
    const name = mark.querySelector(".cell-name")!.getBoundingClientRect();
    const row = mark.getBoundingClientRect();

    return {
      inside: badge.top >= row.top && badge.bottom <= row.bottom && badge.right <= row.right,
      sameLine: Math.abs(badge.top - name.top) < name.height,
      badgeIsLastChild: mark.lastElementChild!.classList.contains("ashi-mark-badge"),
    };
  });

  expect(geo).toEqual({ inside: true, sameLine: true, badgeIsLastChild: true });
});

test("touch targets: the demo controls and the phone nav are at least 44px tall", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?instant");

  for (const sel of [
    "#run",
    "#reset",
    "#nav-deals",
    "#nav-contacts",
    "label:has(#mode-with)",
    "label:has(#mode-without)",
    ".search",
  ]) {
    const box = (await page.locator(sel).first().boundingBox())!;
    expect(box.height, sel).toBeGreaterThanOrEqual(43.5);
  }

  expect(
    await page.locator(".search input").evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
  ).toBeGreaterThanOrEqual(16);
});

test("on a phone every tag shows its whole words", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await run(page);

  const cut = await page.evaluate(
    () =>
      [...document.querySelectorAll("#deal-list .ashi-mark-badge")].filter((b) => b.scrollWidth > b.clientWidth).length,
  );

  expect(cut).toBe(0);
});

test("the narrow deals table has no header row that disagrees with its rows", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?instant");
  await expect(page.locator("#deal-head")).toBeHidden();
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
