// Conformance: the snapshot and every SSE message match the protocol's JSON Schemas
// (protocol/*.schema.json, docs/PROTOCOL.md). No ports: the handler is called directly.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { redactValues } from "@ashiato/core";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "../src/index.js";
import type { Snapshot, StreamMessage } from "../src/index.js";
import { PROOF, act, add, browser, readStream, run, site } from "./helpers.js";
import type { Message } from "./helpers.js";

const DIR = join(import.meta.dirname, "../../../protocol");
const ajv = new Ajv2020({ strict: true, strictRequired: false, strictTypes: false, allErrors: true });

for (const name of ["record", "snapshot", "event"])
  ajv.addSchema(JSON.parse(readFileSync(join(DIR, `${name}.schema.json`), "utf8")) as object);

const validator = (ref: string) => {
  const v = ajv.getSchema(ref)!;

  return (value: unknown) => (v(value) ? [] : (v.errors ?? []).map((e) => `${e.instancePath} ${e.message}`));
};

const SNAPSHOT = validator("urn:ashiato:protocol:0.1:snapshot");
const EVENT = validator("urn:ashiato:protocol:0.1:event");
const REDACTED = validator("urn:ashiato:protocol:0.1:record#/$defs/redacted");

/** An SSE message as the protocol's event shape: the `event:` field is the type, the data is `{ detail, state }`. */
const asEvent = (m: Message) => ({ type: m.event, ...(m.data as StreamMessage) });

/** Every record a message carries: the snapshot's, the change detail, and a human detail's. */
function recordsIn(m: Message): unknown[] {
  if (m.event === "state") return (m.data as Snapshot).records;
  const { detail, state } = m.data as StreamMessage;
  const d = detail as Record<string, unknown> | null;

  const human =
    m.event === "human"
      ? [d?.record, ...((d?.records as unknown[]) ?? []), (d?.failed as { record?: unknown } | undefined)?.record]
      : [];

  return [...state.records, ...(m.event === "change" ? [detail] : []), ...human].filter(Boolean);
}

describe("protocol conformance of @ashiato/remote", () => {
  it("the snapshot says protocol 0.1 and validates, from GET state and the stream", async () => {
    const { handle, ledgerOf } = site();
    await run(ledgerOf("a"), true);
    expect(PROTOCOL_VERSION).toBe("0.1");
    const state = (await (await handle(browser("state")))!.json()) as Snapshot;
    expect(state.protocol).toBe("0.1");
    expect(SNAPSHOT(state)).toEqual([]);
    const [open] = await readStream((await handle(browser("events")))!, (m) => m.event === "state");
    expect((open!.data as Snapshot).protocol).toBe("0.1");
    expect(SNAPSHOT(open!.data)).toEqual([]);
  });

  it("every SSE message of a run, an undo, Undo all, a keep, a confirm and a decline validates, with default-redacted records", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");

    const done = (m: Message) =>
      m.event === "human" && ((m.data as StreamMessage).detail as { kind: string }).kind === "confirm";

    const reading = readStream((await handle(browser("events")))!, done, 100);
    await new Promise((r) => setTimeout(r, 0));
    const first = await run(ledger, true);
    ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
    ledger.setActive(null);
    expect((await act(handle, "keep", { id: first.eggs.id })).body.result?.ok).toBe(true);
    expect((await act(handle, "revert", { id: first.eggs.id })).body.result?.ok).toBe(true);
    expect((await act(handle, "decline", { id: first.o.id })).body.result?.ok).toBe(true);
    // A second run: Undo all, then a confirmed order in a third.
    ledger.startBatch("Add the rest", { kind: "agent", name: "Shopping agent", via: "mcp" });
    await ledger.record(add("milk", "Oat milk"));
    await ledger.record(add("bread", "Sourdough"));
    ledger.endBatch();
    expect((await act(handle, "revert-all", {})).body.result?.ok).toBe(true);
    const second = await run(ledger);
    const c = await act(handle, "challenge", { id: second.o.id });
    expect(c.body.result?.ok).toBe(true);
    expect((await act(handle, "confirm", { id: second.o.id, proof: PROOF })).body.result?.ok).toBe(true);
    const msgs = await reading;

    expect(new Set(msgs.map((m) => m.event))).toEqual(
      new Set(["state", "change", "batchstart", "batchend", "human", "active"]),
    );
    const problems: string[] = [];

    for (const m of msgs) {
      const errors = m.event === "state" ? SNAPSHOT(m.data) : EVENT(asEvent(m));

      if (errors.length) problems.push(`${m.event} ${m.id ?? ""}: ${errors.join("; ")}`);

      for (const r of recordsIn(m)) for (const e of REDACTED(r)) problems.push(`${m.event} record: ${e}`);
      const state = m.event === "state" ? (m.data as Snapshot) : (m.data as StreamMessage).state;

      if (state.protocol !== "0.1") problems.push(`${m.event}: protocol ${String(state.protocol)}`);
    }

    expect(problems).toEqual([]);
    expect(
      msgs.filter((m) => m.event === "human").map((m) => ((m.data as StreamMessage).detail as { kind: string }).kind),
    ).toEqual(["keep", "revert", "decline", "revert-all", "confirm"]);
  });

  it("a site that lets more out to the person's own page still sends a valid snapshot", async () => {
    const { handle, ledgerOf } = site({
      redact: (r) => (r.risk === "irreversible" ? { ...redactValues(r), after: r.after } : redactValues(r)),
    });

    await run(ledgerOf("a"));
    const state = (await (await handle(browser("state")))!.json()) as Snapshot;
    expect(state.records.some((r) => "after" in r)).toBe(true);
    expect(SNAPSHOT(state)).toEqual([]);
  });
});
