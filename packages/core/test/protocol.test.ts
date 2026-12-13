// Conformance: what the reference ledger hands out matches the protocol's JSON Schemas
// (protocol/*.schema.json, docs/PROTOCOL.md). Generated runs reach every status; after each step,
// every export(), view, challenge and event detail must validate.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { STATUSES } from "../src/constants.js";
import { Ledger } from "../src/index.js";
import type { ChangeRecord, RecordInput, Status } from "../src/index.js";
import { PROOF, agent, input, seq } from "./helpers.js";

if (process.env.FC_SEED) fc.configureGlobal({ seed: Number(process.env.FC_SEED) });

const DIR = join(import.meta.dirname, "../../../protocol");
const schema = (name: string) => JSON.parse(readFileSync(join(DIR, `${name}.schema.json`), "utf8")) as object;
const ajv = new Ajv2020({ strict: true, strictRequired: false, strictTypes: false, allErrors: true });

for (const name of ["record", "snapshot", "event"]) ajv.addSchema(schema(name));

const validator = (ref: string) => {
  const v = ajv.getSchema(ref);

  if (!v) throw new Error(`no schema ${ref}`);

  return (value: unknown) => (v(value) ? [] : (v.errors ?? []).map((e) => `${e.instancePath} ${e.message}`));
};

const RECORD = validator("urn:ashiato:protocol:0.1:record");
const REDACTED = validator("urn:ashiato:protocol:0.1:record#/$defs/redacted");
const CHALLENGE = validator("urn:ashiato:protocol:0.1:record#/$defs/challenge");
const SUMMARY = validator("urn:ashiato:protocol:0.1:snapshot#/$defs/summary");
const BATCH = validator("urn:ashiato:protocol:0.1:snapshot#/$defs/batch");
const VIEW = validator("urn:ashiato:protocol:0.1:snapshot#/$defs/view");
const EVENT = validator("urn:ashiato:protocol:0.1:event");

type Op =
  | { op: "run"; operator: boolean }
  | { op: "end" }
  | {
      op: "record";
      kind: "read" | "reversible" | "irreversible" | "no-before";
      target: number;
      flag: boolean;
      expires: boolean;
      refs: boolean;
      text: boolean;
    }
  | { op: "revert" | "keep" | "confirm" | "decline" | "challenge"; pick: number }
  | { op: "revertAll" }
  | { op: "active"; target: number | null }
  | { op: "tick"; ms: number };

const TARGETS = [
  { id: "line-eggs", label: "Free-range eggs" },
  { id: "line-milk", label: "Oat milk" },
  { id: "order", label: "Order" },
];

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { arbitrary: fc.record({ op: fc.constant("run" as const), operator: fc.boolean() }), weight: 1 },
  { arbitrary: fc.constant({ op: "end" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      op: fc.constant("record" as const),
      kind: fc.constantFrom("read" as const, "reversible" as const, "irreversible" as const, "no-before" as const),
      target: fc.nat(TARGETS.length - 1),
      flag: fc.boolean(),
      expires: fc.boolean(),
      refs: fc.boolean(),
      text: fc.boolean(),
    }),
    weight: 6,
  },
  {
    arbitrary: fc.record({
      op: fc.constantFrom(
        "revert" as const,
        "keep" as const,
        "confirm" as const,
        "decline" as const,
        "challenge" as const,
      ),
      pick: fc.nat(),
    }),
    weight: 5,
  },
  { arbitrary: fc.constant({ op: "revertAll" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      op: fc.constant("active" as const),
      target: fc.option(fc.nat(TARGETS.length - 1), { nil: null }),
    }),
    weight: 1,
  },
  { arbitrary: fc.record({ op: fc.constant("tick" as const), ms: fc.constantFrom(1, 500, 5000) }), weight: 1 },
);

/** A run of the reference ledger whose handlers fail on a script, so `failed` and failed undos happen too. */
async function play(ops: Op[], failures: boolean[]) {
  let clock = 1000;
  let f = 0;
  const fails = () => failures.length > 0 && failures[f++ % failures.length]!;
  const ledger = new Ledger({ now: () => clock, newId: seq("r"), verify: ({ proof }) => proof === PROOF });

  const flaky = () => {
    if (fails()) throw new Error("the shop said no");
  };

  ledger.register("catalog.search", { risk: "read" });
  ledger.register("cart.add", { risk: "reversible", creates: true, apply: () => {}, revert: flaky });
  ledger.register("order.place", { risk: "irreversible", apply: flaky });
  const problems: string[] = [];
  const statuses = new Set<Status>();

  const check = (what: string, errors: string[]) => {
    if (errors.length) problems.push(`${what}: ${errors.join("; ")}`);
  };

  for (const type of ["change", "batchstart", "batchend", "human", "active"]) {
    ledger.addEventListener(type, (e) => check(`${type} event`, EVENT({ type, detail: (e as CustomEvent).detail })));
  }

  const ids: string[] = [];
  const pick = (n: number) => ids[n % Math.max(ids.length, 1)];

  for (const o of ops) {
    try {
      switch (o.op) {
        case "run":
          ledger.startBatch("Reorder my usual groceries", o.operator ? { ...agent, operator: "op.example" } : agent);
          break;
        case "end":
          ledger.endBatch();
          break;
        case "record": {
          if (!ledger.batch?.running) ledger.startBatch("Reorder my usual groceries", agent);
          const t = TARGETS[o.target]!;

          const base: Partial<RecordInput> = {
            target: t,
            summary: `Changed ${t.label}`,
            ...(o.flag ? { flag: { reason: "Pricier than usual" } } : {}),
            ...(o.expires ? { expiresAt: clock + 1000 } : {}),
            ...(o.refs ? { refs: [{ kind: "test-ref", id: "x1" }] } : {}),
            ...(o.text ? { beforeText: "1 dozen", afterText: "2 dozen" } : {}),
          };

          const rec: RecordInput =
            o.kind === "read"
              ? input({ ...base, action: "catalog.search", before: undefined, after: { q: "eggs" } })
              : o.kind === "reversible"
                ? input({ ...base, action: "cart.add" })
                : o.kind === "no-before"
                  ? input({ ...base, action: "cart.add", before: undefined })
                  : input({
                      ...base,
                      action: "order.place",
                      before: undefined,
                      after: { lines: [{ sku: "eggs", qty: 1 }], total: 4.2 },
                    });

          ids.push((await ledger.record(rec)).id);
          break;
        }

        case "revert": {
          const id = pick(o.pick);

          if (id) await ledger.revert(id);
          break;
        }

        case "keep": {
          const id = pick(o.pick);

          if (id) ledger.keep(id);
          break;
        }

        case "decline": {
          const id = pick(o.pick);

          if (id) ledger.decline(id);
          break;
        }

        case "challenge": {
          const id = pick(o.pick);
          const c = id ? ledger.challenge(id) : undefined;

          if (c?.ok) check("challenge", CHALLENGE(c.challenge));
          break;
        }

        case "confirm": {
          const id = pick(o.pick);

          if (!id) break;
          const c = ledger.challenge(id);

          if (c.ok) {
            check("challenge", CHALLENGE(c.challenge));
            await ledger.confirm(id, PROOF);
          }

          break;
        }

        case "revertAll":
          await ledger.revertAll();
          break;
        case "active":
          ledger.setActive(o.target === null ? null : TARGETS[o.target]!);
          break;
        case "tick":
          clock += o.ms;
          break;
      }
    } catch {
      // A refused agent change (a final batch) throws and stores nothing: not a protocol question.
    }

    const all = ledger.export({ redact: (r) => r });

    for (const r of all) {
      statuses.add(r.status);
      check(`record ${r.id}`, RECORD(r));
    }

    for (const r of ledger.export()) check(`redacted ${r.id}`, REDACTED(r));

    for (const b of new Set(all.map((r) => r.batch)))
      for (const r of ledger.export({ batch: b })) check(`batch export ${r.id}`, REDACTED(r));
    check("summary", SUMMARY(ledger.summary()));

    if (ledger.batch) check("batch", BATCH(ledger.batch));
    check("view", VIEW({ batch: ledger.batch, records: ledger.export(), summary: ledger.summary() }));
  }

  return { problems, statuses };
}

describe("protocol conformance of @ashiato/core", () => {
  it("every export(), view, challenge and event of generated runs validates, and the runs reach every status", async () => {
    const seen = new Set<Status>();
    await fc.assert(
      fc.asyncProperty(
        fc.array(opArb, { minLength: 1, maxLength: 40 }),
        fc.array(fc.boolean(), { maxLength: 4 }),
        async (ops, failures) => {
          const { problems, statuses } = await play(ops, failures);

          for (const s of statuses) seen.add(s);
          expect(problems).toEqual([]);
        },
      ),
      { numRuns: 300 },
    );
    // `reverting` and `confirming` are in-progress and never seen between sync steps here.
    expect([...seen].sort()).toEqual(STATUSES.filter((s) => s !== "reverting" && s !== "confirming").sort());
  });

  it("a record caught mid-undo or mid-confirm validates too", async () => {
    let release!: () => void;

    const wait = new Promise<void>((r) => {
      release = r;
    });

    const ledger = new Ledger({ newId: seq("m"), verify: ({ proof }) => proof === PROOF });
    ledger.register("cart.add", { risk: "reversible", apply: () => {}, revert: () => wait });
    ledger.register("order.place", { risk: "irreversible", apply: () => wait });
    ledger.startBatch("Reorder", agent);
    const a = await ledger.record(input({ action: "cart.add" }));
    // A later run, so the undo's lock doesn't cover the confirm's batch.
    ledger.startBatch("Place it", agent);

    const o = await ledger.record(
      input({ action: "order.place", target: { id: "order", label: "Order" }, before: undefined }),
    );

    ledger.endBatch();
    const undo = ledger.revert(a.id);
    ledger.challenge(o.id);
    const confirm = ledger.confirm(o.id, PROOF);

    for (let i = 0; i < 20 && ledger.get(o.id)?.status !== "confirming"; i++) await Promise.resolve();
    const now = [ledger.get(a.id)!, ledger.get(o.id)!];
    expect(now.map((r) => r.status).sort()).toEqual(["confirming", "reverting"]);

    for (const r of now) expect(RECORD(r)).toEqual([]);
    release();
    await Promise.all([undo, confirm]);
  });

  it("the schemas refuse what a sender must never send", () => {
    const ok: ChangeRecord = {
      id: "r1",
      batch: "b1",
      seq: 1,
      actor: { kind: "agent", name: "Shopping agent", via: "webmcp" },
      intent: "Reorder",
      action: "cart.add",
      target: { id: "line-eggs", label: "Free-range eggs" },
      risk: "reversible",
      summary: "Added free-range eggs",
      status: "applied",
      reviewed: false,
      at: 1000,
    } as ChangeRecord;

    expect(REDACTED(ok)).toEqual([]);
    expect(RECORD({ ...ok, before: { qty: 0 }, after: { qty: 1 }, refs: [{ kind: "k", id: "i" }] })).toEqual([]);
    expect(RECORD({ ...ok, reversibleUntil: 2000 }), "Planned (D48), optional").toEqual([]);

    // Leaks in the redacted shape.
    for (const leak of [
      { after: 1 },
      { before: 0 },
      { refs: [{ kind: "k", id: "i" }] },
      { actor: { ...ok.actor, operator: "op" } },
    ]) {
      expect(REDACTED({ ...ok, ...leak }), JSON.stringify(leak)).not.toEqual([]);
    }

    // Unknown fields, states the policy can't produce, and a missing provenance word.
    expect(RECORD({ ...ok, secret: 1 })).not.toEqual([]);
    expect(RECORD({ ...ok, risk: "read" })).not.toEqual([]);
    expect(RECORD({ ...ok, status: "confirmed" })).not.toEqual([]);
    expect(RECORD({ ...ok, status: "reverted" }), "reverted needs revertedBy").not.toEqual([]);
    expect(RECORD({ ...ok, revertedBy: "person" }), "revertedBy needs reverted").not.toEqual([]);
    expect(RECORD({ ...ok, refs: [{ kind: "", id: "i" }] })).not.toEqual([]);
    expect(RECORD({ ...ok, summary: "" })).not.toEqual([]);

    // The MCP view carries only redacted records, and the status line is text.
    const summary = {
      applied: 1,
      reverted: 0,
      flagged: 0,
      reads: 0,
      pending: 0,
      confirmed: 0,
      declined: 0,
      failed: 0,
      expired: 0,
      total: 1,
      final: false,
    };

    expect(
      VIEW({ protocol: "0.1", status: "1 change applied. It can be undone.", batch: null, records: [ok], summary }),
    ).toEqual([]);
    expect(VIEW({ batch: null, records: [{ ...ok, after: 1 }], summary })).not.toEqual([]);
    expect(VIEW({ protocol: "0.2", batch: null, records: [], summary })).not.toEqual([]);
    expect(VIEW({ batch: null, records: [], summary, capability: "t" }), "never a token").not.toEqual([]);
    expect(EVENT({ type: "human", detail: { kind: "revert-all", batch: "b1", records: [] } })).not.toEqual([]);
  });
});
