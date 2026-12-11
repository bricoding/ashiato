import { describe, expect, it } from "vitest";
import type { ChangeRecord, Handler, HumanDetail, LedgerOptions } from "../src/index.js";
import { agent, confirmAsPerson, events, input, newLedger, PROOF, seq, spyHandler } from "./helpers.js";

const eggs = { id: "line-eggs", label: "Free-range eggs" };
const milk = { id: "line-milk", label: "Oat milk" };
const all = (r: ChangeRecord) => r;

/** A ledger with the grocery-like actions, as a site's own code registers them. */
function site(opts: LedgerOptions = {}, qtyExtra: Partial<Handler> = {}) {
  const ledger = newLedger({ newId: seq("n"), ...opts });
  const add = spyHandler("reversible", { creates: true });
  const qty = spyHandler("reversible", qtyExtra);
  const place = spyHandler("irreversible");
  ledger.register("cart.add", add);
  ledger.register("cart.setQty", qty);
  ledger.register("order.place", place);
  ledger.register("history.read", { risk: "read" });

  return { ledger, add, qty, place };
}

/** One run, recorded in a first ledger and exported in full, as a store would keep it. */
async function stored() {
  const { ledger } = site({ newId: seq("s") });
  ledger.startBatch("Reorder my usual groceries", agent);

  const a = await ledger.record(
    input({ action: "cart.add", target: eggs, before: { qty: 0 }, after: { qty: 1 }, summary: "Added eggs" }),
  );

  const b = await ledger.record(input({ target: milk, summary: "Milk: 1 → 2" }));

  const o = await ledger.record(
    input({
      action: "order.place",
      target: { id: "order", label: "Order" },
      before: undefined,
      after: { lines: 2 },
      summary: "Place the order",
      expiresAt: 5000,
    }),
  );

  await ledger.record({ action: "history.read", target: eggs, after: null, summary: "Read history" });
  ledger.endBatch();

  return { records: ledger.export({ batch: a.batch, redact: all }), a, b, o };
}

describe("import()", () => {
  it("rehydrates records as stored, in seq order, with the latest batch as the ledger's batch (not running)", async () => {
    const { records, a } = await stored();
    const { ledger } = site();
    ledger.import([...records].reverse());
    expect(ledger.current().map((r) => r.id)).toEqual(records.map((r) => r.id));
    expect(ledger.get(a.id)).toEqual(records[0]);
    expect(ledger.batch).toEqual({
      id: a.batch,
      intent: "Reorder my usual groceries",
      actor: { kind: "agent", name: agent.name, via: agent.via },
      running: false,
    });
    expect(ledger.summary()).toMatchObject({ applied: 2, pending: 1, reads: 1 });
  });

  it("fires no events", async () => {
    const { records } = await stored();
    const { ledger } = site();
    const seen: string[] = [];

    for (const t of ["change", "batchstart", "batchend", "human", "active"])
      ledger.addEventListener(t, () => seen.push(t));
    ledger.import(records);
    expect(seen).toEqual([]);
  });

  it("throws into a ledger that has records, or a running batch, or was imported into before, and stores nothing", async () => {
    const { records } = await stored();
    const withRecords = site().ledger;
    withRecords.startBatch("x", agent);
    await withRecords.record(input({ action: "cart.setQty" }));
    withRecords.endBatch();
    expect(() => withRecords.import(records)).toThrow();
    expect(withRecords.current()).toHaveLength(1);

    const running = site().ledger;
    running.startBatch("x", agent);
    expect(() => running.import(records)).toThrow();
    expect(running.current()).toEqual([]);

    const twice = site().ledger;
    twice.import(records.slice(0, 1));
    expect(() => twice.import(records.slice(1))).toThrow();
    expect(twice.current()).toHaveLength(1);
  });

  it("throws on an unregistered action and stores nothing", async () => {
    const { records } = await stored();
    const ledger = newLedger();
    ledger.register("cart.add", spyHandler("reversible", { creates: true }));
    expect(() => ledger.import(records)).toThrow(/cart.setQty/);
    expect(ledger.current()).toEqual([]);
    expect(ledger.batch).toBeNull();
  });

  it("throws on duplicate ids or seqs", async () => {
    const { records } = await stored();
    expect(() => site().ledger.import([...records, records[0]!])).toThrow(/Duplicate/);
    expect(() => site().ledger.import([records[0]!, { ...records[1]!, seq: records[0]!.seq }])).toThrow(/Duplicate/);
  });

  it("throws on a record that breaks the policy: lower than the registered risk, reversible with no before, or a status its risk can't have", async () => {
    const { records, a, o } = await stored();
    const at = (id: string) => records.find((r) => r.id === id)!;
    const one = (r: ChangeRecord) => () => site().ledger.import([r]);
    expect(one({ ...at(o.id), risk: "reversible", status: "applied" })).toThrow();
    const { before: _, ...noBefore } = at(a.id);
    expect(one(noBefore as ChangeRecord)).toThrow();
    expect(one({ ...at(a.id), status: "confirmed" })).toThrow();
    expect(one({ ...at(o.id), status: "done" })).toThrow();
    expect(one({ ...at(a.id), status: "nonsense" as never })).toThrow();
    expect(one({ ...at(a.id), refs: [{ kind: "", id: "x" }] })).toThrow();
  });

  it("builds records from an allow-list: unknown keys are dropped", async () => {
    const { records, a } = await stored();
    const { ledger } = site();
    ledger.import([{ ...records[0]!, sneaky: true } as ChangeRecord, ...records.slice(1)]);
    expect(Object.keys(ledger.get(a.id)!)).not.toContain("sneaky");
  });

  it("a record with no before imports as recorded (irreversible), and its policy outcome doesn't change", async () => {
    const { records, o } = await stored();
    const { ledger } = site();
    ledger.import(records);
    expect(ledger.get(o.id)).toMatchObject({ risk: "irreversible", status: "pending" });
    expect(ledger.get(o.id)!.before).toBeUndefined();
  });

  it('reverting comes back applied, confirming comes back failed with error "interrupted", never confirmed', async () => {
    const { records, a, o } = await stored();

    const crashed = records.map((r) =>
      r.id === a.id
        ? { ...r, status: "reverting" as const }
        : r.id === o.id
          ? { ...r, status: "confirming" as const }
          : r,
    );

    const { ledger, add } = site();
    ledger.import(crashed);
    expect(ledger.get(a.id)!.status).toBe("applied");
    expect(ledger.get(o.id)).toMatchObject({ status: "failed", error: "interrupted" });
    expect(await ledger.revert(a.id)).toEqual({ ok: true });
    expect(add.reverted).toEqual([a.id]);
  });

  it("an imported reversible record can be undone with the stored before, and fires change and human", async () => {
    const { records, b } = await stored();
    let seen: ChangeRecord | undefined;

    const { ledger } = site(
      {},
      {
        revert: (r: ChangeRecord) => {
          seen = r;
        },
      },
    );

    ledger.import(records);
    const human = events(ledger, "human") as HumanDetail[];
    const changes = events(ledger, "change") as ChangeRecord[];
    expect(await ledger.revert(b.id)).toEqual({ ok: true });
    expect(seen).toMatchObject({ id: b.id, before: { qty: 1 }, after: { qty: 2 } });
    expect(changes.map((c) => c.status)).toEqual(["reverting", "reverted"]);
    expect(human).toEqual([
      expect.objectContaining({
        kind: "revert",
        record: expect.objectContaining({ id: b.id, status: "reverted", revertedBy: "person" }),
      }),
    ]);
  });

  it("revertAll works across imported records, newest first, cascades included", async () => {
    const { records, a, b } = await stored();
    const { ledger, add, qty } = site();
    ledger.import(records);
    expect(await ledger.revertAll()).toEqual({ ok: true, reverted: 2 });
    expect(qty.reverted).toEqual([b.id]);
    expect(add.reverted).toEqual([a.id]);
  });

  it("a batch with a confirmed record stays final", async () => {
    const { records, a, o } = await stored();
    const final = records.map((r) => (r.id === o.id ? { ...r, status: "confirmed" as const } : r));
    const { ledger, add } = site();
    ledger.import(final);
    expect(ledger.summary().final).toBe(true);
    expect((await ledger.revert(a.id)).ok).toBe(false);
    expect((await ledger.revertAll()).ok).toBe(false);
    expect(add.reverted).toEqual([]);
  });

  it("the sweep expires stale pending records on the first read", async () => {
    const { records, o } = await stored();
    const { ledger } = site({ now: () => 10_000 });
    const changes = events(ledger, "change") as ChangeRecord[];
    ledger.import(records);
    expect(changes).toEqual([]);
    expect(ledger.get(o.id)!.status).toBe("pending");
    expect(ledger.summary().expired).toBe(1);
    expect(changes).toEqual([expect.objectContaining({ id: o.id, status: "expired" })]);
    expect(ledger.challenge(o.id).ok).toBe(false);
  });

  it("an imported pending record can be confirmed only with a new challenge and the site's verify", async () => {
    const { records, o } = await stored();
    const { ledger, place } = site();
    ledger.import(records);
    expect((await ledger.confirm(o.id, PROOF)).ok).toBe(false);
    expect(await confirmAsPerson(ledger, o.id)).toEqual({ ok: true });
    expect(place.applied).toEqual([o.id]);
  });

  it("new records continue after the highest seq, in a new batch", async () => {
    const { records } = await stored();
    const { ledger } = site();
    ledger.import(records);
    ledger.startBatch("More", agent);
    const r = await ledger.record(input());
    expect(r.seq).toBe(Math.max(...records.map((x) => x.seq)) + 1);
  });

  it("applies the handler's undoForMs to stored records too: the earlier of the stored limit and at + undoForMs", async () => {
    const { records, a, b } = await stored(); // recorded at 1000, with no reversibleUntil
    let clock = 1000;
    const ledger = newLedger({ now: () => clock });
    ledger.register("cart.add", spyHandler("reversible", { creates: true, undoForMs: 500 }));
    ledger.register("cart.setQty", spyHandler("reversible", { undoForMs: 500 }));
    ledger.register("order.place", spyHandler("irreversible"));
    ledger.register("history.read", { risk: "read" });
    ledger.import(records.map((r) => (r.id === b.id ? { ...r, reversibleUntil: 1200 } : r)));
    expect(ledger.get(a.id)!.reversibleUntil).toBe(1500);
    expect(ledger.get(b.id)!.reversibleUntil).toBe(1200);
    clock = 1600;
    expect(await ledger.revert(a.id)).toEqual({ ok: false, reason: "This can no longer be undone." });
    expect(ledger.get(a.id)!.status).toBe("applied");
  });

  it("an empty list is allowed and leaves the ledger empty", () => {
    const { ledger } = site();
    ledger.import([]);
    expect(ledger.current()).toEqual([]);
    expect(ledger.batch).toBeNull();
  });

  describe("with { running: true } (a run carried to the next page)", () => {
    it("the latest batch comes back running, fires no events, and new records join it", async () => {
      const { records, a } = await stored();
      const { ledger } = site();
      const seen: string[] = [];

      for (const t of ["change", "batchstart", "batchend", "human", "active"])
        ledger.addEventListener(t, () => seen.push(t));
      ledger.import(records, { running: true });
      expect(seen).toEqual([]);
      expect(ledger.batch).toMatchObject({ id: a.batch, running: true });
      const r = await ledger.record(input({ target: eggs, summary: "Eggs: 1 → 2" }));
      expect(r.batch).toBe(a.batch);
      expect(r.seq).toBe(Math.max(...records.map((x) => x.seq)) + 1);
      expect(ledger.current().map((x) => x.id)).toEqual([...records.map((x) => x.id), r.id]);
      expect(ledger.summary()).toMatchObject({ applied: 3 });
    });

    it("endBatch() ends the resumed run once, and its batchend carries the same id", async () => {
      const { records, a } = await stored();
      const { ledger } = site();
      ledger.import(records, { running: true });
      const ends = events(ledger, "batchend");
      ledger.endBatch();
      ledger.endBatch();
      expect(ends).toEqual([expect.objectContaining({ id: a.batch, running: false })]);
    });

    it("startBatch() ends the resumed run and starts a new one, as with any running run", async () => {
      const { records, a } = await stored();
      const { ledger } = site();
      ledger.import(records, { running: true });
      const ends = events(ledger, "batchend");
      const b = ledger.startBatch("More", agent);
      expect(ends).toEqual([expect.objectContaining({ id: a.batch })]);
      expect(b.id).not.toBe(a.batch);
    });

    it("a final batch never comes back running", async () => {
      const { records, o } = await stored();
      const final = records.map((r) => (r.id === o.id ? { ...r, status: "confirmed" as const } : r));
      const { ledger } = site();
      ledger.import(final, { running: true });
      expect(ledger.batch!.running).toBe(false);
      await expect(ledger.record(input())).rejects.toThrow();
    });

    it("running: false, or no option, is the default: not running", async () => {
      const { records } = await stored();

      for (const opts of [undefined, {}, { running: false }]) {
        const { ledger } = site();
        ledger.import(records, opts);
        expect(ledger.batch!.running).toBe(false);
      }
    });

    it("an empty list leaves no batch, running or not", () => {
      const { ledger } = site();
      ledger.import([], { running: true });
      expect(ledger.batch).toBeNull();
    });
  });
});
