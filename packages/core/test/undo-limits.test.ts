import { describe, expect, it } from "vitest";
import type { ChangeRecord, Handler, HumanDetail, LedgerOptions } from "../src/index.js";
import { agent, events, input, newLedger, spyHandler } from "./helpers.js";

const eggs = { id: "line-eggs", label: "Free-range eggs" };
const milk = { id: "line-milk", label: "Oat milk" };
const BUSY = "Another action on this is still running. Try again when it finishes.";
const DAY = 24 * 60 * 60 * 1000;

function setup(extra: Partial<Handler> = {}, opts: LedgerOptions = {}) {
  let clock = 1000;
  const ledger = newLedger({ now: () => clock, ...opts });
  const qty = spyHandler("reversible", extra);
  ledger.register("cart.setQty", qty);
  ledger.register("order.place", spyHandler("irreversible"));
  ledger.register("history.read", { risk: "read" });
  ledger.startBatch("Reorder", agent);

  return {
    ledger,
    qty,
    tick: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}

describe("reversibleUntil", () => {
  it("is kept from the input on reversible records", async () => {
    const { ledger } = setup();
    const r = await ledger.record(input({ reversibleUntil: 5000 }));
    expect(r.reversibleUntil).toBe(5000);
  });

  it("comes from the handler's undoForMs, counted from the record's time", async () => {
    const { ledger } = setup({ undoForMs: 7 * DAY });
    const r = await ledger.record(input());
    expect(r.reversibleUntil).toBe(1000 + 7 * DAY);
  });

  it("with both, the earlier one wins (a call can shorten the site's window, never extend it)", async () => {
    const { ledger } = setup({ undoForMs: 1000 });
    expect((await ledger.record(input({ reversibleUntil: 1500 }))).reversibleUntil).toBe(1500);
    expect((await ledger.record(input({ reversibleUntil: 9999 }))).reversibleUntil).toBe(2000);
  });

  it("is not set on read or irreversible records", async () => {
    const { ledger } = setup();

    const read = await ledger.record({
      action: "history.read",
      target: eggs,
      after: null,
      summary: "Read",
      reversibleUntil: 5000,
    });

    const order = await ledger.record({
      action: "order.place",
      target: eggs,
      after: 1,
      summary: "Order",
      reversibleUntil: 5000,
    });

    const noBefore = await ledger.record({
      action: "cart.setQty",
      target: eggs,
      after: 1,
      summary: "No before",
      reversibleUntil: 5000,
    });

    for (const r of [read, order, noBefore]) expect(r.reversibleUntil).toBeUndefined();
  });

  it("register throws on a negative or non-number undoForMs; record throws on a non-number reversibleUntil", async () => {
    const ledger = newLedger();
    expect(() => ledger.register("a", { risk: "reversible", apply() {}, revert() {}, undoForMs: -1 })).toThrow();
    expect(() =>
      ledger.register("b", { risk: "reversible", apply() {}, revert() {}, undoForMs: Number.NaN }),
    ).toThrow();
    ledger.register("c", { risk: "reversible", apply() {}, revert() {} });
    ledger.startBatch("x", agent);
    await expect(ledger.record(input({ action: "c", reversibleUntil: "soon" as never }))).rejects.toThrow();
    expect(ledger.current()).toEqual([]);
  });

  it("is in the default export (display data)", async () => {
    const { ledger } = setup();
    await ledger.record(input({ reversibleUntil: 5000 }));
    expect(ledger.export()[0]!.reversibleUntil).toBe(5000);
  });

  it("past it, revert refuses with a reason, calls no handler, fires no event, and the record stays applied", async () => {
    const { ledger, qty, tick } = setup();
    const r = await ledger.record(input({ reversibleUntil: 2000 }));
    tick(1000); // exactly at the limit: still allowed
    ledger.endBatch();

    const r2 = await (async () => {
      ledger.startBatch("x", agent);

      return ledger.record(input({ target: milk, reversibleUntil: 2000 }));
    })();

    const changes = events(ledger, "change");
    expect(await ledger.revert(r2.id)).toEqual({ ok: true });
    tick(1);
    changes.length = 0;
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: "This can no longer be undone." });
    expect(qty.reverted).toEqual([r2.id]);
    expect(changes).toEqual([]);
    expect(ledger.get(r.id)!.status).toBe("applied");
  });

  it("revertAll stops at the first record past its limit, newest first; what it reverted stays reverted", async () => {
    const { ledger, qty, tick } = setup();
    const old = await ledger.record(input({ reversibleUntil: 1500 }));
    const fresh = await ledger.record(input({ target: milk, reversibleUntil: 99_999 }));
    ledger.endBatch();
    const human = events(ledger, "human") as HumanDetail[];
    tick(1000);
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: "This can no longer be undone.", reverted: 1 });
    expect(qty.reverted).toEqual([fresh.id]);
    expect(ledger.get(old.id)!.status).toBe("applied");
    expect(human).toEqual([
      expect.objectContaining({
        kind: "revert-all",
        failed: expect.objectContaining({ reason: "This can no longer be undone." }),
      }),
    ]);
  });

  it("revertAll with nothing it may undo is refused and fires nothing", async () => {
    const { ledger, tick } = setup();
    await ledger.record(input({ reversibleUntil: 1500 }));
    ledger.endBatch();
    tick(1000);
    const seen = events(ledger, "change");
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: "This can no longer be undone.", reverted: 0 });
    expect(seen).toEqual([]);
  });
});

describe("canRevert", () => {
  it("true lets the undo run", async () => {
    const { ledger, qty } = setup({ canRevert: () => true });
    const r = await ledger.record(input());
    expect(await ledger.revert(r.id)).toEqual({ ok: true });
    expect(qty.reverted).toEqual([r.id]);
  });

  it("is called with a copy of the record before the handler", async () => {
    const calls: string[] = [];
    let got: ChangeRecord | undefined;

    const { ledger } = setup({
      canRevert: (r: ChangeRecord) => {
        calls.push("can");
        got = r;

        return true;
      },
      revert: () => {
        calls.push("revert");
      },
    });

    const r = await ledger.record(input());
    await ledger.revert(r.id);
    expect(calls).toEqual(["can", "revert"]);
    expect(got).toMatchObject({ id: r.id, status: "applied", before: { qty: 1 } });
    expect(ledger.get(r.id)!.status).toBe("reverted");
  });

  it("false refuses with a generic reason; a string refuses with that reason; neither calls revert or fires an event", async () => {
    for (const [answer, reason] of [
      [false, "This can't be undone now."],
      ["You changed this since. Undo it by hand.", "You changed this since. Undo it by hand."],
    ] as const) {
      const { ledger, qty } = setup({ canRevert: () => answer });
      const r = await ledger.record(input());
      const seen = events(ledger, "change");
      expect(await ledger.revert(r.id)).toEqual({ ok: false, reason });
      expect(qty.reverted).toEqual([]);
      expect(seen).toEqual([]);
      expect(ledger.get(r.id)!.status).toBe("applied");
    }
  });

  it("anything but true refuses (truthy is not enough)", async () => {
    const { ledger, qty } = setup({ canRevert: () => 1 as never });
    const r = await ledger.record(input());
    expect((await ledger.revert(r.id)).ok).toBe(false);
    expect(qty.reverted).toEqual([]);
  });

  it("a throw refuses with the reason", async () => {
    const { ledger, qty } = setup({
      canRevert: () => {
        throw new Error("stock service down");
      },
    });

    const r = await ledger.record(input());
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: "Undo refused: stock service down" });
    expect(qty.reverted).toEqual([]);
  });

  it("may be async", async () => {
    const { ledger, qty } = setup({ canRevert: async () => "Changed since" });
    const r = await ledger.record(input());
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: "Changed since" });
    const ok = setup({ canRevert: async () => true });
    const r2 = await ok.ledger.record(input());
    expect(await ok.ledger.revert(r2.id)).toEqual({ ok: true });
    expect(qty.reverted).toEqual([]);
  });

  it("runs under the undo's lock: a second undo while it runs is refused as busy, and the lock is released after", async () => {
    let release!: (v: boolean) => void;

    const { ledger } = setup({
      canRevert: () =>
        new Promise<boolean>((r) => {
          release = r;
        }),
    });

    const r = await ledger.record(input());
    const first = ledger.revert(r.id);
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: BUSY });
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: BUSY, reverted: 0 });
    release(false);
    expect((await first).ok).toBe(false);
    expect(ledger.get(r.id)!.status).toBe("applied");
  });

  it("times out under stepTimeoutMs: refused, lock released", async () => {
    const { ledger, qty } = setup({ canRevert: () => new Promise<boolean>(() => {}) }, { stepTimeoutMs: 5 });
    const r = await ledger.record(input());
    expect(await ledger.revert(r.id)).toEqual({ ok: false, reason: "Undo refused: timed out" });
    expect(ledger.get(r.id)!.status).toBe("applied");
    expect(qty.reverted).toEqual([]);
  });

  it("revertAll stops at a refused record, newest first", async () => {
    const { ledger, qty } = setup({
      canRevert: (r: ChangeRecord) => (r.target.id === eggs.id ? "Changed since" : true),
    });

    await ledger.record(input({ target: eggs }));
    const m = await ledger.record(input({ target: milk }));
    ledger.endBatch();
    expect(await ledger.revertAll()).toEqual({ ok: false, reason: "Changed since", reverted: 1 });
    expect(qty.reverted).toEqual([m.id]);
  });

  it("is not called past reversibleUntil", async () => {
    let called = 0;

    const { ledger, tick } = setup({
      canRevert: () => {
        called++;

        return true;
      },
    });

    const r = await ledger.record(input({ reversibleUntil: 1001 }));
    tick(10);
    expect((await ledger.revert(r.id)).ok).toBe(false);
    expect(called).toBe(0);
  });
});
