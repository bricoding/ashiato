import { describe, expect, it } from "vitest";
import { Ledger } from "../src/index.js";
import type { ChangeRecord, Handler } from "../src/index.js";
import { agent, confirmAsPerson, newLedger, PROOF, seq } from "./helpers.js";

/** A cart the handlers really change: apply writes `after`, revert puts `before` back. */
function cart(ledger: Ledger, extra: Partial<Handler> = {}) {
  const qty = new Map<string, number>();
  const write = (r: ChangeRecord, v: unknown): void => {
    qty.set(r.target.id, (v as { qty: number }).qty);
  };

  ledger.register("cart.set", {
    risk: "reversible",
    apply: (r) => write(r, r.after),
    revert: (r) => write(r, r.before),
    ...extra,
  });
  ledger.register("cart.add", {
    risk: "reversible",
    creates: true,
    apply: (r) => write(r, r.after),
    revert: (r) => {
      qty.delete(r.target.id);
    },
  });
  ledger.register("price.lock", { risk: "irreversible", apply: (r) => write(r, r.after) });

  /** What the site would record: `before` is the live value. */
  const set = (id: string, to: number, action = "cart.set") =>
    ledger.record({
      action,
      target: { id, label: id === "eggs" ? "Eggs" : "Milk" },
      before: { qty: qty.get(id) ?? 0 },
      after: { qty: to },
      summary: `${id} to ${to}`,
    });

  return { qty, set };
}

describe("undo never writes over a later change on the same target", () => {
  it("the trial's case: the older of two changes waits for the newer one, and the cart ends right", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    ledger.startBatch("x", agent);
    const older = await set("eggs", 2);
    const newer = await set("eggs", 5);
    ledger.endBatch();

    const refused = await ledger.revert(older.id);
    expect(refused).toEqual({ ok: false, reason: "Eggs was changed again later. Undo that change first." });
    expect(qty.get("eggs")).toBe(5);
    expect(ledger.get(older.id)!.status).toBe("applied");

    expect(await ledger.revert(newer.id)).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(2);
    expect(await ledger.revert(older.id)).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(0);
  });

  it("other targets are not affected", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    ledger.startBatch("x", agent);
    const eggs = await set("eggs", 2);
    await set("milk", 1);

    expect(await ledger.revert(eggs.id)).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(0);
    expect(qty.get("milk")).toBe(1);
  });

  it("a refusal fires no event", async () => {
    const ledger = newLedger();
    const { set } = cart(ledger);
    ledger.startBatch("x", agent);
    const older = await set("eggs", 2);
    await set("eggs", 5);
    const seen: string[] = [];

    for (const type of ["change", "human"]) ledger.addEventListener(type, () => seen.push(type));
    await ledger.revert(older.id);
    expect(seen).toEqual([]);
  });

  it("Undo all for an earlier run stops at a change a later run made on the same target", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    const one = ledger.startBatch("one", agent);
    await set("milk", 1);
    await set("eggs", 2);
    ledger.startBatch("two", agent);
    await set("eggs", 5);
    ledger.endBatch();

    // Newest first: eggs (blocked by run two) comes before milk, so it stops there.
    const res = await ledger.revertAll({ batch: one.id });
    expect(res).toEqual({ ok: false, reason: "Eggs was changed again later. Undo that change first.", reverted: 0 });
    expect(qty.get("eggs")).toBe(5);
    expect(qty.get("milk")).toBe(1);
  });

  it("Undo all inside one run unwinds newest first, so changes on the same target never block it", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    ledger.startBatch("x", agent);
    await set("eggs", 2);
    await set("eggs", 5);
    ledger.endBatch();

    expect(await ledger.revertAll()).toEqual({ ok: true, reverted: 2 });
    expect(qty.get("eggs")).toBe(0);
  });

  it("a confirm that landed after the change blocks its undo, even though it was recorded first", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    ledger.startBatch("one", agent);
    const held = await set("eggs", 9, "price.lock"); // held for the person
    ledger.startBatch("two", agent);
    const change = await set("eggs", 2);
    expect(await confirmAsPerson(ledger, held.id)).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(9);

    const res = await ledger.revert(change.id);
    expect(res).toEqual({ ok: false, reason: "Eggs was changed again later, and that change can't be undone." });
    expect(qty.get("eggs")).toBe(9);
  });

  it("a confirm that landed before the change does not block it", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    ledger.startBatch("one", agent);
    const held = await set("eggs", 9, "price.lock");
    expect(await confirmAsPerson(ledger, held.id)).toEqual({ ok: true });
    ledger.startBatch("two", agent);
    const change = await set("eggs", 2);

    expect(await ledger.revert(change.id)).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(9);
  });

  it("a pending change on the target does not block: it hasn't changed anything yet", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    ledger.startBatch("x", agent);
    const change = await set("eggs", 2);
    await set("eggs", 9, "price.lock");

    expect(await ledger.revert(change.id)).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(0);
  });

  it("undoing a create still cascades over later changes it can reach", async () => {
    const ledger = newLedger();
    const { qty, set } = cart(ledger);
    ledger.startBatch("x", agent);
    const add = await set("eggs", 1, "cart.add");
    const more = await set("eggs", 3);

    expect(await ledger.revert(add.id)).toEqual({ ok: true });
    expect(qty.has("eggs")).toBe(false);
    expect(ledger.get(more.id)).toMatchObject({ status: "reverted", revertedBy: "cascade" });
  });

  it("while an undo runs, an agent change to its target is refused, so the undo can't write over it", async () => {
    let finish!: () => void;
    const ledger = newLedger();
    const { qty, set } = cart(ledger, { canRevert: () => new Promise<boolean>((r) => (finish = () => r(true))) });
    ledger.startBatch("x", agent);
    const older = await set("eggs", 2);
    const undo = ledger.revert(older.id);

    await expect(set("eggs", 5)).rejects.toThrow("The person is undoing a change to Eggs. Try again when it finishes.");
    await set("milk", 1); // another target is free
    finish();
    expect(await undo).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(0);
    expect(ledger.current().filter((r) => r.target.id === "eggs")).toHaveLength(1);
  });

  it("two undos on one target don't overlap: the second is refused as busy", async () => {
    let finish!: () => void;
    const ledger = newLedger();
    const { qty, set } = cart(ledger, { canRevert: () => new Promise<boolean>((r) => (finish = () => r(true))) });
    ledger.startBatch("x", agent);
    const older = await set("eggs", 2);
    const newer = await set("eggs", 5);
    ledger.endBatch();
    const first = ledger.revert(newer.id);

    expect((await ledger.revert(older.id)).ok).toBe(false);
    finish();
    expect(await first).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(2);
  });

  it("a confirm on the target waits for an undo there: it is refused as busy", async () => {
    let finish!: () => void;
    const ledger = newLedger();
    const { qty, set } = cart(ledger, { canRevert: () => new Promise<boolean>((r) => (finish = () => r(true))) });
    ledger.startBatch("one", agent);
    const held = await set("eggs", 9, "price.lock");
    ledger.startBatch("two", agent);
    const change = await set("eggs", 2);
    const undo = ledger.revert(change.id);

    expect((await confirmAsPerson(ledger, held.id)).ok).toBe(false);
    finish();
    expect(await undo).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(0);
    expect(await confirmAsPerson(ledger, held.id)).toEqual({ ok: true });
    expect(qty.get("eggs")).toBe(9);
  });

  it("after import, a confirm that landed after a change still refuses that change's undo", async () => {
    const first = newLedger();
    const { set } = cart(first);
    first.startBatch("one", agent);
    const change = await set("eggs", 2);
    first.startBatch("two", agent);
    const held = await set("eggs", 9, "price.lock");
    expect(await confirmAsPerson(first, held.id)).toEqual({ ok: true });
    const stored = [...new Set([change.batch, held.batch])].flatMap((b) =>
      first.export({ batch: b, redact: (r) => r }),
    );

    const next = new Ledger({ now: () => 1000, newId: seq("n"), verify: ({ proof }) => proof === PROOF });
    cart(next);
    next.import(stored);
    expect((await next.revert(change.id)).ok).toBe(false);
  });

  it("after import, a change made after a confirm can still be undone (the CRM case)", async () => {
    const first = newLedger();
    const { set } = cart(first);
    first.startBatch("one", agent);
    const held = await set("eggs", 9, "price.lock");
    expect(await confirmAsPerson(first, held.id)).toEqual({ ok: true });
    first.startBatch("two", agent);
    const change = await set("eggs", 2);
    expect(first.get(held.id)!.confirmedAfterSeq).toBe(held.seq);
    const stored = [held.batch, change.batch].flatMap((b) => first.export({ batch: b, redact: (r) => r }));

    const next = new Ledger({ now: () => 1000, newId: seq("n") });
    const site = cart(next);
    site.qty.set("eggs", 2);
    next.import(stored, { running: true });
    expect(await next.revert(change.id)).toEqual({ ok: true });
    expect(site.qty.get("eggs")).toBe(9);
  });

  it("after import, a confirm recorded before a change but confirmed after it still refuses the change's undo", async () => {
    const first = newLedger();
    const { set } = cart(first);
    first.startBatch("one", agent);
    const held = await set("eggs", 9, "price.lock");
    first.startBatch("two", agent);
    const change = await set("eggs", 2);
    first.endBatch();
    expect(await confirmAsPerson(first, held.id)).toEqual({ ok: true });
    expect(first.get(held.id)!.confirmedAfterSeq).toBe(change.seq);
    const stored = [held.batch, change.batch].flatMap((b) => first.export({ batch: b, redact: (r) => r }));

    const next = new Ledger({ now: () => 1000, newId: seq("n") });
    cart(next);
    next.import(stored);
    expect(await next.revert(change.id)).toEqual({
      ok: false,
      reason: "Eggs was changed again later, and that change can't be undone.",
    });
  });

  it("after import, a stored confirm without confirmedAfterSeq (an older store) counts as landing last", async () => {
    const first = newLedger();
    const { set } = cart(first);
    first.startBatch("one", agent);
    const held = await set("eggs", 9, "price.lock");
    expect(await confirmAsPerson(first, held.id)).toEqual({ ok: true });
    first.startBatch("two", agent);
    const change = await set("eggs", 2);
    const stored = [held.batch, change.batch]
      .flatMap((b) => first.export({ batch: b, redact: (r) => r }))
      .map(({ confirmedAfterSeq: _, ...r }) => r as ChangeRecord);

    const next = new Ledger({ now: () => 1000, newId: seq("n") });
    cart(next);
    next.import(stored);
    expect((await next.revert(change.id)).ok).toBe(false);
  });

  it("import refuses confirmedAfterSeq on a record that isn't confirmed", () => {
    const next = new Ledger({ now: () => 1000, newId: seq("n") });
    cart(next);
    const pending = {
      id: "p1",
      batch: "b1",
      seq: 1,
      actor: agent,
      intent: "x",
      action: "price.lock",
      target: { id: "eggs", label: "Eggs" },
      after: { qty: 9 },
      risk: "irreversible",
      summary: "Lock the price",
      status: "pending",
      reviewed: false,
      at: 1000,
      confirmedAfterSeq: 1,
    } as ChangeRecord;
    expect(() => next.import([pending])).toThrow(/confirmedAfterSeq/);
  });

  it("after import, the order of stored reversible changes still holds", async () => {
    const first = newLedger();
    const { set } = cart(first);
    first.startBatch("x", agent);
    const older = await set("eggs", 2);
    const newer = await set("eggs", 5);
    first.endBatch();

    const next = new Ledger({ now: () => 1000, newId: seq("n") });
    const site = cart(next);
    site.qty.set("eggs", 5);
    next.import(first.export({ redact: (r) => r }).reverse());
    expect((await next.revert(older.id)).ok).toBe(false);
    expect(await next.revert(newer.id)).toEqual({ ok: true });
    expect(await next.revert(older.id)).toEqual({ ok: true });
    expect(site.qty.get("eggs")).toBe(0);
  });
});
