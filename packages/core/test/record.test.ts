import { describe, expect, it } from "vitest";
import { agent, events, input, newLedger, spyHandler } from "./helpers.js";
import { Ledger } from "../src/index.js";
import type { ChangeRecord } from "../src/index.js";

function setup() {
  const ledger = newLedger();
  const h = spyHandler("reversible");
  const order = spyHandler("irreversible");
  ledger.register("cart.setQty", h);
  ledger.register("order.place", order);
  ledger.register("history.read", { risk: "read" });
  ledger.startBatch("Reorder my usual groceries", agent);

  return { ledger, h, order };
}

describe("record()", () => {
  it("read is logged as done", async () => {
    const { ledger } = setup();
    expect((await ledger.record(input({ action: "history.read", before: null }))).status).toBe("done");
  });

  it("reversible applies now", async () => {
    const { ledger, h } = setup();
    const r = await ledger.record(input());
    expect(h.applied).toEqual([r.id]);
    expect(r).toMatchObject({
      id: "c2",
      seq: 1,
      status: "applied",
      reviewed: false,
      at: 1000,
      actor: agent,
      intent: "Reorder my usual groceries",
    });
  });

  it("irreversible is held", async () => {
    const { ledger, order } = setup();
    expect((await ledger.record(input({ action: "order.place", before: null }))).status).toBe("pending");
    expect(order.applied).toEqual([]);
  });

  it("reversible without before is held as pending", async () => {
    const { ledger, h } = setup();
    const r = await ledger.record(input({ before: undefined }));
    expect(r).toMatchObject({ status: "pending", risk: "irreversible" });
    expect(h.applied).toEqual([]);
  });

  it("needs a running batch", async () => {
    const ledger = newLedger();
    ledger.register("cart.setQty", spyHandler());
    await expect(ledger.record(input())).rejects.toThrow("startBatch() before record()");
    ledger.startBatch("x", agent);
    ledger.endBatch();
    await expect(ledger.record(input())).rejects.toThrow("startBatch() before record()");
  });

  it("refuses unregistered actions, reads included", async () => {
    const { ledger } = setup();
    await expect(ledger.record(input({ action: "cart.nope" }))).rejects.toThrow(
      'No handler registered for "cart.nope"',
    );
    await expect(ledger.record(input({ action: "db.read", risk: "read" }))).rejects.toThrow(
      'No handler registered for "db.read"',
    );
  });

  it("needs a summary", async () => {
    const { ledger } = setup();
    await expect(ledger.record(input({ summary: undefined }))).rejects.toThrow('Action "cart.setQty" needs a summary');
  });

  it("apply that throws or rejects stores nothing", async () => {
    const ledger = newLedger();
    ledger.register("a", {
      risk: "reversible",
      apply() {
        throw new Error("out of stock");
      },
      revert() {},
    });
    ledger.register("b", {
      risk: "reversible",
      async apply() {
        throw new Error("timeout");
      },
      revert() {},
    });
    ledger.startBatch("x", agent);
    const changes = events(ledger, "change");
    await expect(ledger.record(input({ action: "a" }))).rejects.toThrow("out of stock");
    await expect(ledger.record(input({ action: "b" }))).rejects.toThrow("timeout");
    expect(ledger.current()).toEqual([]);
    expect(changes).toEqual([]);
  });

  it("waits for an async apply", async () => {
    const ledger = newLedger();
    let done = false;
    ledger.register("a", {
      risk: "reversible",
      async apply() {
        await Promise.resolve();
        done = true;
      },
      revert() {},
    });
    ledger.startBatch("x", agent);
    await ledger.record(input({ action: "a" }));
    expect(done).toBe(true);
  });

  it("drops unknown input keys and cannot preset ledger-owned fields", async () => {
    const { ledger } = setup();

    const r = await ledger.record({
      ...input(),
      revertedBy: "person",
      status: "confirmed",
      accountNumber: "12345678",
    } as never);

    expect(r).not.toHaveProperty("revertedBy");
    expect(r).not.toHaveProperty("accountNumber");
    expect(r.status).toBe("applied");
  });

  it("refuses a duplicate id", async () => {
    const ledger = new Ledger({ newId: () => "same" });
    ledger.register("cart.setQty", spyHandler());
    ledger.startBatch("x", agent);
    await ledger.record(input());
    await expect(ledger.record(input())).rejects.toThrow('Duplicate record id "same"');
    expect(ledger.current()).toHaveLength(1);
  });

  it("default ids are unique across ledgers", async () => {
    const [a, b] = [new Ledger({ now: () => 1 }), new Ledger({ now: () => 1 })];

    for (const l of [a, b]) {
      l.register("cart.setQty", spyHandler());
      l.startBatch("x", agent);
    }

    expect((await a.record(input())).id).not.toBe((await b.record(input())).id);
    expect(a.batch!.id).not.toBe(b.batch!.id);
  });

  it("a nested record made inside apply comes after its parent", async () => {
    const ledger = newLedger();
    ledger.register("child", spyHandler());
    ledger.register("parent", {
      risk: "reversible",
      async apply() {
        await ledger.record(input({ action: "child" }));
      },
      revert() {},
    });
    ledger.startBatch("x", agent);
    await ledger.record(input({ action: "parent" }));
    expect(ledger.current().map((r) => r.action)).toEqual(["parent", "child"]);
  });

  it("change event carries the record", async () => {
    const { ledger } = setup();
    const seen = events(ledger, "change") as ChangeRecord[];
    const r = await ledger.record(input());
    expect(seen.map((x) => x.id)).toEqual([r.id]);
  });
});

describe("batches", () => {
  it("fire batchstart and batchend", () => {
    const ledger = newLedger();
    const start = events(ledger, "batchstart");
    const end = events(ledger, "batchend");
    ledger.startBatch("x", agent);
    ledger.endBatch();
    expect(start).toHaveLength(1);
    expect(end).toEqual([expect.objectContaining({ running: false })]);
  });

  it("starting a new run ends one still running", () => {
    const ledger = newLedger();
    const end = events(ledger, "batchend");
    const first = ledger.startBatch("x", agent);
    expect(() => ledger.startBatch("y", agent)).not.toThrow();
    expect(end).toEqual([expect.objectContaining({ id: first.id })]);
  });

  it("keeps external refs as { kind, id } only, in order", async () => {
    const { ledger } = setup();

    const refs = [
      { kind: "ap2-mandate", id: "m-1", signature: "secret" },
      { kind: "pap-approval", id: "a-9" },
    ];

    const r = await ledger.record({ ...input({ action: "order.place", before: null }), refs } as never);
    expect(r.refs).toEqual([
      { kind: "ap2-mandate", id: "m-1" },
      { kind: "pap-approval", id: "a-9" },
    ]);
    refs[0]!.id = "changed";
    expect(ledger.get(r.id)!.refs![0]!.id).toBe("m-1");
  });

  it("has no refs when none are given, and drops the old mandate key", async () => {
    const { ledger } = setup();
    const r = await ledger.record({ ...input(), mandate: "m-1" } as never);
    expect(r).not.toHaveProperty("refs");
    expect(r).not.toHaveProperty("mandate");
  });

  it("refuses malformed refs and stores nothing", async () => {
    const { ledger } = setup();

    for (const refs of [
      "m-1",
      [{ kind: "ap2-mandate" }],
      [{ kind: "", id: "m-1" }],
      [{ kind: "ap2-mandate", id: 7 }],
    ]) {
      await expect(ledger.record({ ...input(), refs } as never)).rejects.toThrow(/refs/);
    }

    expect(ledger.current()).toEqual([]);
  });

  it("copies the actor and drops a caller-supplied operator", async () => {
    const { ledger } = setup();
    const a = { ...agent, operator: "bank.example" };
    ledger.startBatch("y", a);
    a.kind = "person";
    ledger.batch!.actor.kind = "person";
    const r = await ledger.record(input());
    expect(r.actor).toEqual(agent);
  });
});
