// D47–D49: the person comes back later. Every change is kept in the site's history store; a run is
// opened again with openBatch behind the person's cookie, even after a restart; a receipt goes out
// when the run ends, with one link to the history page and no undo or confirm link.
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import type { ChangeRecord } from "@ashiato/core";
import { memoryStore, receiptCheck } from "@ashiato/history";
import type { HistoryStore } from "@ashiato/history";
import type { App, Mail } from "../src/app.ts";
import { ANA, BEN, ORIGIN, agent, call, makeApp, page, signIn } from "./helpers.ts";

const DAY = 24 * 60 * 60 * 1000;
let clock: number;
let store: HistoryStore;
let mailDir: string;
let app: App;
let ana: Client;

/** The test outbox: each receipt written to a file, as a mail server would hand it on. */
const outbox = (m: Mail) => {
  writeFileSync(join(mailDir, `${m.to}-${Date.now()}-${Math.random()}.json`), JSON.stringify(m));
};

const mails = (): Mail[] => {
  return readdirSync(mailDir).map((f) => JSON.parse(readFileSync(join(mailDir, f), "utf8")) as Mail);
};

const boot = (over = {}) => makeApp({ now: () => clock, history: store, outbox, ...over });

beforeEach(async () => {
  clock = Date.UTC(2026, 10, 26, 9);
  store = memoryStore({ now: () => clock });
  mailDir = mkdtempSync(join(tmpdir(), "ashiato-mail-"));
  app = boot();
  ana = await agent(app);
});

afterEach(async () => {
  await ana.close();
});

/** Two adds and an order, then the finish tool ends the run. */
async function shop(c: Client = ana) {
  await c.callTool({ name: "add_to_cart", arguments: { sku: "sourdough", qty: 1 } });
  await c.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 2 } });
  await c.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
  await c.callTool({ name: "review_cart_changes", arguments: {} });
  const records = app.person("ana").ledger.current();

  return { batch: records[0]!.batch, records, by: (s: string) => records.find((r) => r.summary === s)! };
}

const state = async (a: App, batch: string, cookie: string) => {
  const res = await call(a, page(`/history/${batch}/state`, { cookie }));

  return { status: res.status, body: res.status === 200 ? ((await res.json()) as { records: ChangeRecord[] }) : null };
};

it("every change lands in the store in full, and the order expires in 24 hours", async () => {
  const { batch, by } = await shop();
  const stored = (await store.batch(batch))!;
  expect(stored.person).toBe("ana");
  expect(stored.records.find((r) => r.summary === "Added Sourdough loaf")!.before).toEqual({
    sku: "sourdough",
    qty: 0,
  });
  expect(by("Place the order").expiresAt).toBe(clock + DAY);
});

it("/history lists the person's runs behind the cookie, each with its history page link", async () => {
  const { batch } = await shop();
  const cookie = await signIn(app);
  const res = await call(app, page("/history", { cookie }));
  expect(res.status).toBe(200);

  const { runs } = (await res.json()) as {
    runs: { id: string; href: string; summary: { applied: number; pending: number } }[];
  };

  expect(runs.map((r) => r.id)).toEqual([batch]);
  expect(runs[0]).toMatchObject({ href: `${ORIGIN}/history.html?batch=${batch}`, summary: { applied: 2, pending: 1 } });
  expect((await call(app, page("/history"))).status).toBe(401);
});

it("a week later, after a restart, the person undoes one change from the history route; the store says so", async () => {
  const { batch, by } = await shop();
  clock += 7 * DAY;
  // Restart: a new process with the same store. Nothing else survives.
  const later = boot();
  const cookie = await signIn(later);
  const before = await state(later, batch, cookie);
  expect(before.status).toBe(200);
  expect(before.body!.records.map((r) => r.summary)).toEqual([
    "Added Sourdough loaf",
    "Added Free-range eggs",
    "Place the order",
  ]);

  const res = await call(
    later,
    page(`/history/${batch}/revert`, { body: { id: by("Added Free-range eggs").id }, cookie }),
  );

  expect(((await res.json()) as { result: { ok: boolean } }).result).toEqual({ ok: true });
  await vi.waitFor(async () =>
    expect((await store.batch(batch))!.records.find((r) => r.summary === "Added Free-range eggs")!.status).toBe(
      "reverted",
    ),
  );
  expect(
    (await state(later, batch, cookie)).body!.records.find((r) => r.summary === "Added Sourdough loaf")!.status,
  ).toBe("applied");
});

it("the week-old order has expired: it shows as expired and can't be confirmed", async () => {
  const { batch, by } = await shop();
  clock += 7 * DAY;
  const later = boot();
  const cookie = await signIn(later);
  const id = by("Place the order").id;
  const c = await call(later, page(`/history/${batch}/challenge`, { body: { id }, cookie }));
  expect(((await c.json()) as { result: { ok: boolean } }).result.ok).toBe(false);
  expect((await state(later, batch, cookie)).body!.records.find((r) => r.id === id)!.status).toBe("expired");
  await vi.waitFor(async () =>
    expect((await store.batch(batch))!.records.find((r) => r.id === id)!.status).toBe("expired"),
  );
});

it("the MCP bearer token reaches none of the history routes, with or without the cookie", async () => {
  const { batch, by } = await shop();
  const cookie = await signIn(app);
  const bearer = { authorization: `Bearer ${ANA.mcpToken}` };

  for (const req of [
    page("/history", { headers: bearer }),
    page("/history", { headers: bearer, cookie }),
    page(`/history/${batch}/state`, { headers: bearer }),
    page(`/history/${batch}/state`, { headers: bearer, cookie }),
    page(`/history/${batch}/revert`, { headers: bearer, cookie, body: { id: by("Added Sourdough loaf").id } }),
  ]) {
    expect((await call(app, req)).status, req.url).toBe(403);
  }

  // Without the cookie, nothing either.
  expect((await call(app, page(`/history/${batch}/state`))).status).toBe(403);
  expect(app.person("ana").ledger.get(by("Added Sourdough loaf").id)!.status).toBe("applied");
});

it("another person can't open the run, even after a restart", async () => {
  const { batch } = await shop();
  const later = boot();
  const ben = await signIn(later, BEN.signinCode);
  expect((await state(later, batch, ben)).status).toBe(404);
});

it("the run's receipt, written to a file, names every change with its state, and has one link: the history page", async () => {
  const { batch, records } = await shop();
  await vi.waitFor(() => expect(mails()).toHaveLength(1));
  const [mail] = mails();
  expect(mail!.to).toBe("ana");
  expect(receiptCheck(mail!, records, { now: clock })).toEqual([]);
  expect(mail!.text).toContain("Place the order: Waiting for you, not done");
  expect(mail!.text).toContain(`${ORIGIN}/history.html?batch=${batch}`);
  expect(mail!.html).not.toMatch(/\/ashiato\/|\/history\/[^"]*\/(revert|confirm|challenge)/);
});

it("agent sets a quantity on Tuesday, the person changes it on Wednesday: Thursday's undo from history is refused with the reason, and nothing changes", async () => {
  clock = Date.UTC(2026, 10, 24, 9); // a Tuesday
  await ana.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 1 } });
  await ana.callTool({ name: "set_quantity", arguments: { sku: "eggs", qty: 2 } });
  await ana.callTool({ name: "review_cart_changes", arguments: {} });

  const qty = app
    .person("ana")
    .ledger.current()
    .find((r) => r.action === "cart.setQty")!;

  expect(qty.reversibleUntil).toBe(clock + 7 * DAY);
  clock += DAY; // Wednesday: the person sets 5 on the site's own cart
  app.person("ana").cart.setQty("eggs", 5);
  clock += DAY; // Thursday
  const cookie = await signIn(app);
  const res = await call(app, page(`/history/${qty.batch}/revert`, { body: { id: qty.id }, cookie }));
  const { result } = (await res.json()) as { result: { ok: boolean; reason?: string } };
  expect(result).toEqual({
    ok: false,
    reason: "Free-range eggs changed since: it is now 5. Undo the later change first, or change it by hand.",
  });
  expect(app.person("ana").cart.line("eggs")!.qty).toBe(5);
  expect(app.person("ana").ledger.get(qty.id)!.status).toBe("applied");
});

it("past the site's 7 days, an undo from history is refused even after a restart", async () => {
  const { batch, by } = await shop();
  clock += 8 * DAY;
  const later = boot();
  const cookie = await signIn(later);

  const res = await call(
    later,
    page(`/history/${batch}/revert`, { body: { id: by("Added Sourdough loaf").id }, cookie }),
  );

  expect(((await res.json()) as { result: unknown }).result).toEqual({
    ok: false,
    reason: "This can no longer be undone.",
  });
});

it("an unauthenticated or foreign /history/<batch> request creates nothing: no handler, no opened run, no store read", async () => {
  const { batch } = await shop();
  let reads = 0;

  const counted: HistoryStore = {
    ...store,
    batch: (id) => {
      reads++;

      return store.batch(id);
    },
  };

  const fresh = boot({ history: counted });

  for (let i = 0; i < 20; i++) {
    const res = await call(fresh, page(`/history/${crypto.randomUUID()}/state`));
    expect(res.status).toBe(403);
  }

  expect((await call(fresh, page(`/history/${batch}/events`))).status).toBe(403);
  expect(reads).toBe(0);
  expect(fresh.stats()).toMatchObject({ runRemotes: 0, openedRuns: 0 });
  // Signed in, a run that isn't theirs (or doesn't exist) is a 404 and is not cached either.
  const ben = await signIn(fresh, BEN.signinCode);
  expect((await call(fresh, page(`/history/${batch}/state`, { cookie: ben }))).status).toBe(404);
  expect((await call(fresh, page(`/history/${crypto.randomUUID()}/state`, { cookie: ben }))).status).toBe(404);
  expect(fresh.stats()).toMatchObject({ runRemotes: 0, openedRuns: 0 });
  // Ana's own run is opened once.
  const cookie = await signIn(fresh);
  expect((await call(fresh, page(`/history/${batch}/state`, { cookie }))).status).toBe(200);
  expect(fresh.stats()).toMatchObject({ runRemotes: 1, openedRuns: 1 });
});
