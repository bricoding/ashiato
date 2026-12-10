import { describe, expect, it } from "vitest";
import { Ledger } from "@ashiato/core";
import type { Actor, ChangeRecord, RecordInput } from "@ashiato/core";
import { keepHistory, memoryStore, openBatch, summaryOf } from "../src/index.js";
import type { HistoryStore } from "../src/index.js";

const agent: Actor = { kind: "agent", name: "Shopping agent", via: "mcp" };
const PROOF = "assertion-signed-by-the-person";
const DAY = 24 * 60 * 60 * 1000;
const eggs = { id: "line-eggs", label: "Free-range eggs" };
const milk = { id: "line-milk", label: "Oat milk" };

/** The site's own setup, run for every ledger it makes: the live one and each one opened from history. */
function siteSetup(cart: Map<string, number>, log: string[]) {
  return (ledger: Ledger) => {
    ledger.register("cart.setQty", {
      risk: "reversible",
      undoForMs: 14 * DAY,
      apply: (r) => {
        cart.set(r.target.id, (r.after as { qty: number }).qty);
        log.push(`apply ${r.id}`);
      },
      revert: (r) => {
        cart.set(r.target.id, (r.before as { qty: number }).qty);
        log.push(`revert ${r.id}`);
      },
    });
    ledger.register("order.place", {
      risk: "irreversible",
      apply: (r) => {
        log.push(`place ${r.id}`);
      },
    });
    ledger.register("history.read", { risk: "read" });
  };
}

const qty = (target = eggs, from = 1, to = 2): RecordInput => ({
  action: "cart.setQty",
  target,
  before: { qty: from },
  after: { qty: to },
  summary: `${target.label}: ${from} → ${to}`,
});

async function aRun(store: HistoryStore, clock: { now: number }) {
  const cart = new Map<string, number>();
  const log: string[] = [];
  const setup = siteSetup(cart, log);
  const ledger = new Ledger({ now: () => clock.now, verify: ({ proof }) => proof === PROOF });
  setup(ledger);
  const kept = keepHistory(ledger, store, { person: "pat" });
  ledger.startBatch("Reorder my usual groceries", agent);
  const a = await ledger.record(qty(eggs));
  const b = await ledger.record(qty(milk, 1, 3));

  const o = await ledger.record({
    action: "order.place",
    target: { id: "order", label: "Order" },
    after: { lines: 2 },
    summary: "Place the order",
    expiresAt: clock.now + DAY,
  });

  await ledger.record({ action: "history.read", target: eggs, after: null, summary: "Read history" });
  ledger.endBatch();
  await kept.flushed();

  return { ledger, kept, cart, log, setup, a, b, o };
}

describe("keepHistory", () => {
  it("writes every record in full on every change, under the person", async () => {
    const store = memoryStore();
    const clock = { now: 1000 };
    const { ledger, a, b, o, kept } = await aRun(store, clock);
    const stored = await store.batch(a.batch);
    expect(stored?.person).toBe("pat");
    expect(stored?.records.map((r) => r.id)).toEqual([a.id, b.id, o.id, expect.any(String)]);
    expect(stored?.records[0]).toEqual(ledger.get(a.id));
    expect(stored?.records[0]!.before).toEqual({ qty: 1 }); // in full, not redacted
    await ledger.revert(b.id);
    await kept.flushed();
    expect((await store.batch(a.batch))?.records.find((r) => r.id === b.id)?.status).toBe("reverted");
  });

  it("writes in order, even with a slow async store", async () => {
    const inner = memoryStore();
    const seen: string[] = [];

    const slow: HistoryStore = {
      ...inner,
      put: async (record, person) => {
        await new Promise((r) => setTimeout(r, record.status === "reverting" ? 20 : 1));
        seen.push(record.status);
        await inner.put(record, person);
      },
    };

    const ledger = new Ledger();
    siteSetup(new Map(), [])(ledger);
    const kept = keepHistory(ledger, slow, { person: "pat" });
    ledger.startBatch("x", agent);
    const r = await ledger.record(qty());
    ledger.endBatch();
    await ledger.revert(r.id);
    await kept.flushed();
    expect((await inner.batch(r.batch))?.records[0]!.status).toBe("reverted");
    expect(seen.at(-1)).toBe("reverted");
  });

  it("stop() stops writing; a failing put goes to onError, never into the ledger", async () => {
    const errors: unknown[] = [];

    const broken: HistoryStore = {
      ...memoryStore(),
      put: () => {
        throw new Error("disk full");
      },
    };

    const ledger = new Ledger();
    siteSetup(new Map(), [])(ledger);
    const kept = keepHistory(ledger, broken, { person: "pat", onError: (e) => errors.push(e) });
    ledger.startBatch("x", agent);
    await expect(ledger.record(qty())).resolves.toBeTruthy();
    await kept.flushed();
    expect(errors).toHaveLength(1);
    kept.stop();
    await ledger.record(qty(milk));
    await kept.flushed();
    expect(errors).toHaveLength(1);
  });

  it("needs a person", () => {
    expect(() => keepHistory(new Ledger(), memoryStore(), { person: "" })).toThrow();
  });
});

describe("memoryStore list", () => {
  it("lists one person's batches, newest first, with summaries, paged by before and limit", async () => {
    const clock = { now: 1000 };
    const store = memoryStore({ now: () => clock.now });
    const first = await aRun(store, clock);
    clock.now += DAY;
    const second = await aRun(store, clock);
    await store.put({ ...first.a, id: "other", batch: "someone-else" }, "sam");
    const all = await store.list({ person: "pat", limit: 10 });
    expect(all.map((b) => b.id)).toEqual([second.a.batch, first.a.batch]);
    expect(all[0]).toMatchObject({
      person: "pat",
      intent: "Reorder my usual groceries",
      summary: { applied: 2, pending: 1, reads: 1 },
    });
    expect((await store.list({ person: "pat", limit: 1 })).map((b) => b.id)).toEqual([second.a.batch]);
    expect((await store.list({ person: "pat", limit: 10, before: all[0]!.at })).map((b) => b.id)).toEqual([
      first.a.batch,
    ]);
    expect((await store.list({ person: "sam", limit: 10 })).map((b) => b.id)).toEqual(["someone-else"]);
  });

  it("store records are copies", async () => {
    const store = memoryStore();
    const clock = { now: 1000 };
    const { a } = await aRun(store, clock);
    const got = (await store.batch(a.batch))!;
    got.records[0]!.status = "reverted";
    expect((await store.batch(a.batch))!.records[0]!.status).toBe("applied");
  });
});

describe("summaryOf", () => {
  it("counts like ledger.summary(), with pending past expiresAt counted as expired, and final when one is confirmed", () => {
    const base = {
      batch: "b",
      seq: 1,
      actor: agent,
      intent: "i",
      action: "a",
      target: eggs,
      after: 1,
      summary: "s",
      reviewed: false,
      at: 0,
    };

    const rec = (over: Partial<ChangeRecord>): ChangeRecord =>
      ({ ...base, id: crypto.randomUUID(), risk: "reversible", status: "applied", ...over }) as ChangeRecord;

    const s = summaryOf(
      [
        rec({}),
        rec({ status: "reverted" }),
        rec({ risk: "read", status: "done" }),
        rec({ risk: "irreversible", status: "pending", expiresAt: 10 }),
        rec({ risk: "irreversible", status: "pending" }),
      ],
      20,
    );

    expect(s).toMatchObject({ applied: 1, reverted: 1, reads: 1, pending: 1, expired: 1, total: 2, final: false });
    expect(summaryOf([rec({ risk: "irreversible", status: "confirmed" })]).final).toBe(true);
  });
});

describe("openBatch", () => {
  it("rehydrates one batch into a fresh ledger with the site's handlers; an undo there calls the handler with the stored before", async () => {
    const store = memoryStore();
    const clock = { now: 1000 };
    const { a, b } = await aRun(store, clock);
    const cart = new Map([["line-milk", 3]]);
    const log: string[] = [];
    const opened = await openBatch(store, a.batch, siteSetup(cart, log), { person: "pat", now: () => clock.now });
    expect(opened).not.toBeNull();
    expect(opened!.current().map((r) => r.id)).toContain(b.id);
    expect(await opened!.revert(b.id)).toEqual({ ok: true });
    expect(log).toEqual([`revert ${b.id}`]);
    expect(cart.get("line-milk")).toBe(1);
  });

  it("is null for an unknown batch or another person's", async () => {
    const store = memoryStore();
    const clock = { now: 1000 };
    const { a } = await aRun(store, clock);
    expect(await openBatch(store, "nope", siteSetup(new Map(), []), { person: "pat" })).toBeNull();
    expect(await openBatch(store, a.batch, siteSetup(new Map(), []), { person: "sam" })).toBeNull();
  });

  it("writes what the person does there back to the store, under the batch's person", async () => {
    const store = memoryStore();
    const clock = { now: 1000 };
    const { a, b } = await aRun(store, clock);

    const opened = (await openBatch(store, a.batch, siteSetup(new Map(), []), {
      person: "pat",
      now: () => clock.now,
    }))!;

    await opened.revert(b.id);
    await new Promise((r) => setTimeout(r, 0));
    const stored = await store.batch(a.batch);
    expect(stored?.person).toBe("pat");
    expect(stored?.records.find((r) => r.id === b.id)?.status).toBe("reverted");
  });

  it("a server restart (new ledgers, same store) keeps undo working, a week later by the clock", async () => {
    const store = memoryStore();
    const clock = { now: 1000 };
    const { a, b, o } = await aRun(store, clock);
    clock.now += 7 * DAY;
    // "Restart": nothing from the first run survives but the store.
    const log: string[] = [];

    const opened = (await openBatch(store, a.batch, siteSetup(new Map(), log), {
      person: "pat",
      now: () => clock.now,
    }))!;

    expect(await opened.revert(a.id)).toEqual({ ok: true });
    expect(log).toEqual([`revert ${a.id}`]);
    // The week-old order expired: it can't be confirmed.
    expect(opened.get(o.id)!.status).toBe("expired");
    expect(opened.challenge(o.id).ok).toBe(false);
    // Past the site's 14 days, undo is refused.
    clock.now += 8 * DAY;

    const later = (await openBatch(store, a.batch, siteSetup(new Map(), log), {
      person: "pat",
      now: () => clock.now,
    }))!;

    expect(await later.revert(b.id)).toEqual({ ok: false, reason: "This can no longer be undone." });
  });

  it("refuses a setup that registers nothing for a stored action (handlers come from code, never storage)", async () => {
    const store = memoryStore();
    const clock = { now: 1000 };
    const { a } = await aRun(store, clock);
    await expect(
      openBatch(
        store,
        a.batch,
        (l) => {
          l.register("cart.setQty", { risk: "reversible", apply() {}, revert() {} });
        },
        { person: "pat" },
      ),
    ).rejects.toThrow(/order.place/);
  });
});
