// Conformance: `structuredContent.ashiato` matches the protocol's view schema
// (protocol/snapshot.schema.json#/$defs/view, docs/PROTOCOL.md), and the panel reads views from
// later 0.x senders that add fields it doesn't know.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Ledger } from "@ashiato/core";
import type { Actor } from "@ashiato/core";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, reviewView, viewOf } from "../src/index.js";

const DIR = join(import.meta.dirname, "../../../protocol");
const ajv = new Ajv2020({ strict: true, strictRequired: false, strictTypes: false, allErrors: true });

for (const name of ["record", "snapshot", "event"])
  ajv.addSchema(JSON.parse(readFileSync(join(DIR, `${name}.schema.json`), "utf8")) as object);

const v = ajv.getSchema("urn:ashiato:protocol:0.1:snapshot#/$defs/view")!;
const VIEW = (value: unknown) => (v(value) ? [] : (v.errors ?? []).map((e) => `${e.instancePath} ${e.message}`));

const agent: Actor = { kind: "agent", name: "Shopping agent", via: "mcp" };

/** A server ledger with the grocery shapes: a read, reversible adds with refs, a flagged swap, an order. */
async function shop() {
  let n = 0;
  const ledger = new Ledger({ newId: () => `r${++n}`, verify: ({ proof }) => proof === "ok" });
  ledger.register("catalog.search", { risk: "read" });
  ledger.register("cart.add", { risk: "reversible", creates: true, apply: () => {}, revert: () => {} });
  ledger.register("order.place", { risk: "irreversible", apply: () => {} });
  ledger.startBatch("Reorder my usual groceries", { ...agent, operator: "op.example" });
  await ledger.record({
    action: "catalog.search",
    target: { id: "history", label: "Order history" },
    after: { limit: 3 },
    summary: "Read your order history",
  });

  const eggs = await ledger.record({
    action: "cart.add",
    target: { id: "line-eggs", label: "Free-range eggs" },
    before: { qty: 0 },
    after: { qty: 1 },
    summary: "Added free-range eggs",
    refs: [{ kind: "test-ref", id: "x" }],
  });

  await ledger.record({
    action: "cart.add",
    target: { id: "line-milk", label: "Almond milk" },
    before: { qty: 0 },
    after: { qty: 2 },
    summary: "Swapped oat milk for almond milk",
    flag: { reason: "Oat milk was out of stock" },
    beforeText: "2 × Oat milk",
    afterText: "2 × Almond milk",
  });

  const order = await ledger.record({
    action: "order.place",
    target: { id: "order", label: "Order" },
    after: { total: 48.2 },
    summary: "Place the order",
    expiresAt: Date.now() + 86_400_000,
  });

  return { ledger, eggs, order };
}

describe("protocol conformance of structuredContent.ashiato", () => {
  it("reviewView() says protocol 0.1 and validates through a run, an undo, Undo all and a decline", async () => {
    const { ledger, eggs, order } = await shop();
    expect(PROTOCOL_VERSION).toBe("0.1");
    const views = [reviewView(ledger)];
    ledger.endBatch();
    views.push(reviewView(ledger));
    await ledger.revert(eggs.id);
    views.push(reviewView(ledger));
    await ledger.revertAll();
    views.push(reviewView(ledger));
    ledger.decline(order.id);
    views.push(reviewView(ledger));

    for (const view of views) {
      expect(view.protocol).toBe("0.1");
      expect(VIEW(view)).toEqual([]);
    }

    expect(views[0]!.records.map((r) => r.risk)).toEqual(["read", "reversible", "reversible", "irreversible"]);
  });

  it("the view carries only what export() lets out by default", async () => {
    const { ledger } = await shop();
    const view = reviewView(ledger);
    expect(view.records).toEqual(ledger.export());
    expect(view.batch).toEqual(ledger.batch);
    expect(view.summary).toEqual(ledger.summary());
    // A view built from full records would leak raw values: the schema refuses it.
    expect(VIEW({ ...view, records: ledger.export({ redact: (r) => r }) })).not.toEqual([]);
  });

  it("the panel reads a view with the planned optional fields (status, Planned (D52); reversibleUntil, Planned (D48))", async () => {
    const { ledger } = await shop();
    const view = { ...reviewView(ledger), status: "1 order is waiting for you. It is not done." };
    view.records = view.records.map((r) => ({ ...r, reversibleUntil: Date.now() + 7 * 86_400_000 }));
    expect(VIEW(view)).toEqual([]);
    expect(viewOf({ structuredContent: { ashiato: view } })?.records).toHaveLength(4);
    expect(
      viewOf({ structuredContent: { ashiato: { ...view, protocol: "0.2", later: true } } }),
      "a reader ignores fields it doesn't know",
    ).not.toBeNull();
  });
});
