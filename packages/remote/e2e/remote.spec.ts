// The fixture page's ledger lives on the server; every element binds to it through remoteLedger.
// Pages in one browser context share a session cookie, so they share one server ledger.
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { TEST_PROOF } from "../fixtures/proof.js";

async function open(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/index.html");
  await page.evaluate(() => window.fixture.ready);
  expect(errors).toEqual([]);

  return page;
}

/** The agent's run: the site's own tools, called server-side for this session. */
const agentRun = (page: Page) => page.evaluate(() => fetch("/fixture/agent", { method: "POST" }).then((r) => r.status));
const mark = (page: Page) => page.locator('ashi-mark[target="line-tea"]');

const status = (page: Page, risk: string) =>
  page.evaluate((k) => window.fixture.remote.current().find((r) => r.risk === k)?.status ?? null, risk);

test("two pages of one session see the same records, and each other's undo", async ({ context }) => {
  const a = await open(context);
  const b = await open(context);
  expect(await agentRun(a)).toBe(200);

  for (const p of [a, b]) {
    await expect(mark(p)).toHaveAttribute("data-state-agent-applied", "");
    await expect(mark(p)).toContainText("Changed by agent");
    await expect(p.getByRole("button", { name: "Undo: Added green tea" })).toBeVisible(); // the reversible change, in the trail
    await expect(p.locator("ashi-review")).toContainText("Place the order");
  }

  const announced = b.evaluate(
    () =>
      new Promise<string>((resolve) =>
        document.addEventListener("ashi-announce", (e) => resolve((e as CustomEvent<string>).detail), { once: true }),
      ),
  );

  await a.getByRole("button", { name: "Undo: Added green tea" }).click();
  await expect.poll(() => status(a, "reversible")).toBe("reverted");

  await expect(mark(b)).not.toHaveAttribute("data-state-agent-applied", "");
  await expect(mark(b)).not.toContainText("Changed by agent");
  await expect.poll(() => status(b, "reversible")).toBe("reverted");
  expect(await announced).toMatch(/green tea/i);
  await expect(b.locator("ashi-review")).toContainText(/undone|reverted/i);
});

test("a confirm needs the test proof; page script alone never confirms", async ({ context }) => {
  const a = await open(context);
  const b = await open(context);
  await agentRun(a);
  await expect(b.locator("ashi-review")).toContainText("Place the order");

  // What an agent driving the page could try: no challenge, made-up proofs, a challenge and a guess.
  const tries = await a.evaluate(async () => {
    const r = window.fixture.remote;
    const o = r.current().find((x) => x.risk === "irreversible")!;
    const out = [await r.confirm(o.id, { verified: true })];
    const c = await r.challenge(o.id);
    const nonce = c.ok ? c.challenge.nonce : "";

    for (const proof of [true, "user-verification", { token: "guess", nonce }]) out.push(await r.confirm(o.id, proof));

    return out.map((x) => x.ok);
  });

  expect(tries).toEqual([false, false, false, false]);
  expect(await status(b, "irreversible")).toBe("pending");

  // The person's proof (the test stands in for the server-checked passkey).
  const ok = await a.evaluate(async (token) => {
    const r = window.fixture.remote;
    const o = r.current().find((x) => x.risk === "irreversible")!;
    const c = await r.challenge(o.id);

    if (!c.ok) return c;

    return r.confirm(o.id, { token, nonce: c.challenge.nonce });
  }, TEST_PROOF);

  expect(ok).toEqual({ ok: true });
  await expect(b.locator("ashi-review")).toContainText("Confirmed.");
  await expect.poll(() => status(b, "irreversible")).toBe("confirmed");
});

test("a decline goes to the server ledger; the other page sees it declined", async ({ context }) => {
  const a = await open(context);
  const b = await open(context);
  await agentRun(a);
  await expect(a.locator("ashi-review")).toContainText("Place the order");
  // The page's own redaction lets the order's frozen content through, for the site's confirm step; nothing else.
  const order = await a.evaluate(() => window.fixture.remote.current().find((r) => r.risk === "irreversible")!.after);
  expect(order).toEqual(expect.objectContaining({ total: 3.5 }));

  const values = await a.evaluate(() =>
    window.fixture.remote.current().map((r) => ({ risk: r.risk, keys: Object.keys(r) })),
  );

  expect(values.find((v) => v.risk === "reversible")!.keys).not.toContain("after");
  expect(values.find((v) => v.risk === "reversible")!.keys).not.toContain("before");

  const declined = await a.evaluate(() => {
    const r = window.fixture.remote;

    return r.decline(r.current().find((x) => x.risk === "irreversible")!.id);
  });

  expect(declined.ok).toBe(true);
  await expect(a.locator("ashi-review")).toContainText("You declined");
  await expect(b.locator("ashi-review")).toContainText("You declined");
  await expect.poll(() => status(b, "irreversible")).toBe("declined");
});

test("another session sees none of these records and can't act on them", async ({ context, browser }) => {
  const a = await open(context);
  await agentRun(a);
  // The page's mirror catches up over the event stream; wait for it rather than racing it.
  await expect.poll(() => a.evaluate(() => window.fixture.remote.current().length)).toBe(2);
  const ids = await a.evaluate(() => window.fixture.remote.current().map((r) => r.id));
  expect(ids).toHaveLength(2);

  const other = await browser.newContext();

  try {
    const c = await open(other);
    expect(await c.evaluate(() => window.fixture.remote.current())).toEqual([]);
    await expect(mark(c)).not.toHaveAttribute("data-state-agent-applied", "");

    const results = await c.evaluate(async (ids) => {
      const r = window.fixture.remote;

      return [await r.revert(ids[0]!), await r.keep(ids[0]!), await r.decline(ids[1]!), await r.challenge(ids[1]!)].map(
        (x) => x.ok,
      );
    }, ids);

    expect(results).toEqual([false, false, false, false]);
    expect(await status(a, "reversible")).toBe("applied");
    expect(await status(a, "irreversible")).toBe("pending");
  } finally {
    await other.close();
  }
});

test("a cross-site page can't drive the routes with the person's cookie", async ({ context }) => {
  const a = await open(context);
  await agentRun(a);
  await expect.poll(() => a.evaluate(() => window.fixture.remote.current().length)).toBeGreaterThan(0);
  const id = await a.evaluate(() => window.fixture.remote.current()[0]!.id);

  // Without the custom header (what a cross-site form or no-cors fetch can send): refused.
  const res = await a.evaluate(async (id) => {
    const r = await fetch("/ashiato/revert", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ id }),
    });

    return r.status;
  }, id);

  expect(res).toBe(403);
  expect(await status(a, "reversible")).toBe("applied");
});
