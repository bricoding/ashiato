import { describe, expect, it } from "vitest";
import type { Handler, LedgerOptions } from "../src/index.js";
import { agent, events, input, newLedger, spyHandler } from "./helpers.js";

const CHANGED = "Free-range eggs has changed since. Undo would overwrite that change, so it was left as it is.";
const eggs = { id: "line-eggs", label: "Free-range eggs" };
const milk = { id: "line-milk", label: "Oat milk" };
const never = () => new Promise<unknown>(() => {});

async function setup(extra: Partial<Handler>, opts: LedgerOptions = {}, targets = [eggs]) {
  const ledger = newLedger(opts);
  const handler = spyHandler("reversible", extra);

  ledger.register("cart.setQty", handler);
  ledger.startBatch("Reorder", agent);
  const records = [];

  for (const target of targets) records.push(await ledger.record(input({ target })));

  ledger.endBatch();

  return { ledger, handler, records, changes: events(ledger, "change") };
}

describe("Handler.current: an undo never overwrites a change made outside the ledger", () => {
  it("undoes when the live value matches after", async () => {
    const { ledger, handler, records } = await setup({ current: () => ({ qty: 2 }) });

    expect(await ledger.revert(records[0]!.id)).toEqual({ ok: true });
    expect(handler.reverted).toEqual([records[0]!.id]);
  });

  it("compares by content, not key order", async () => {
    const { ledger, records } = await setup({ current: () => JSON.parse('{"qty":2}') as unknown });

    expect((await ledger.revert(records[0]!.id)).ok).toBe(true);
  });

  it("refuses when the live value differs: no handler, no event, record stays applied", async () => {
    const { ledger, handler, records, changes } = await setup({ current: () => ({ qty: 5 }) });

    expect(await ledger.revert(records[0]!.id)).toEqual({ ok: false, reason: CHANGED });
    expect(handler.reverted).toEqual([]);
    expect(changes).toHaveLength(0);
    expect(ledger.get(records[0]!.id)!.status).toBe("applied");
  });

  it("works with an async current", async () => {
    const same = await setup({ current: async () => ({ qty: 2 }) });
    const diff = await setup({ current: async () => ({ qty: 3 }) });

    expect((await same.ledger.revert(same.records[0]!.id)).ok).toBe(true);
    expect(await diff.ledger.revert(diff.records[0]!.id)).toEqual({ ok: false, reason: CHANGED });
  });

  it("gets a copy of the record", async () => {
    const seen: string[] = [];
    const { ledger, records } = await setup({
      current: (r) => {
        seen.push(r.id);
        r.after = { qty: 99 };

        return { qty: 2 };
      },
    });

    expect((await ledger.revert(records[0]!.id)).ok).toBe(true);
    expect(seen).toEqual([records[0]!.id]);
  });

  it("a throw refuses with the reason", async () => {
    const { ledger, handler, records } = await setup({
      current: () => {
        throw new Error("page gone");
      },
    });

    expect(await ledger.revert(records[0]!.id)).toEqual({ ok: false, reason: "Undo refused: page gone" });
    expect(handler.reverted).toEqual([]);
  });

  it("a timeout refuses, and the lock is released", async () => {
    const { ledger, records } = await setup({ current: never }, { stepTimeoutMs: 5 });
    const refused = { ok: false, reason: "Undo refused: timed out" };

    expect(await ledger.revert(records[0]!.id)).toEqual(refused);
    expect(await ledger.revert(records[0]!.id)).toEqual(refused);
    expect(ledger.get(records[0]!.id)!.status).toBe("applied");
  });

  it("runs before canRevert: on a mismatch canRevert is not called", async () => {
    const log: string[] = [];
    const { ledger, records } = await setup({
      current: () => ({ qty: 5 }),
      canRevert: () => {
        log.push("can");

        return true;
      },
    });

    expect((await ledger.revert(records[0]!.id)).ok).toBe(false);
    expect(log).toEqual([]);
  });

  it("on a match canRevert still runs and can still refuse", async () => {
    const { ledger, records } = await setup({ current: () => ({ qty: 2 }), canRevert: () => "Not now" });

    expect(await ledger.revert(records[0]!.id)).toEqual({ ok: false, reason: "Not now" });
  });

  it("revertAll stops at the mismatched record, newest first", async () => {
    const { ledger, handler, records } = await setup(
      { current: (r) => (r.target.id === eggs.id ? { qty: 5 } : { qty: 2 }) },
      {},
      [eggs, milk],
    );

    expect(await ledger.revertAll()).toEqual({
      ok: false,
      reason: CHANGED,
      reverted: 1,
    });
    expect(handler.reverted).toEqual([records[1]!.id]);
    expect(ledger.get(records[0]!.id)!.status).toBe("applied");
  });

  it("is not asked about cascaded records", async () => {
    const asked: string[] = [];
    const ledger = newLedger();

    ledger.register("cart.add", spyHandler("reversible", { creates: true, current: () => ({ qty: 2 }) }));
    ledger.register(
      "cart.setQty",
      spyHandler("reversible", {
        current: (r) => {
          asked.push(r.id);

          return { qty: 99 };
        },
      }),
    );
    ledger.startBatch("x", agent);
    const created = await ledger.record(input({ action: "cart.add" }));
    const later = await ledger.record(input());

    ledger.endBatch();

    expect((await ledger.revert(created.id)).ok).toBe(true);
    expect(ledger.get(later.id)!.status).toBe("reverted");
    expect(asked).toEqual([]);
  });

  it("without current or canRevert the undo still starts synchronously", async () => {
    const { ledger, handler, records } = await setup({});
    const undo = ledger.revert(records[0]!.id);

    expect(handler.reverted).toEqual([records[0]!.id]);
    await undo;
  });
});
