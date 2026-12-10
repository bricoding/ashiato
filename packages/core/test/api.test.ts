/**
 * The frozen public API of @ashiato/core (gate "Ledger API frozen", 2026-11-21; see docs/API.md).
 * Every list here is written out by hand, so any change to the API is a visible diff in this file.
 * If this fails, the change is either a mistake or a deliberate API change: follow docs/API.md.
 * The type-level checks run under `pnpm -r typecheck`.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import * as core from "../src/index.js";
import { HUMAN_KINDS, LEDGER_EVENTS, Ledger, RISKS, STATUSES } from "../src/index.js";
import type {
  Actor,
  Batch,
  ChangeRecord,
  DisplayText,
  ExternalRef,
  Handler,
  HumanKind,
  LedgerEvent,
  RecordInput,
  Result,
  RevertAllResult,
  ReviewSource,
  ReviewSourceEvent,
  Risk,
  Status,
  StatusText,
  Summary,
  Target,
} from "../src/index.js";

describe("@ashiato/core public API", () => {
  it("runtime exports", () => {
    const exports = Object.keys(core)
      .sort()
      .map((name) => {
        const v = (core as Record<string, unknown>)[name];

        return typeof v === "function" ? `${name}/${v.length}` : name;
      });

    expect(exports).toEqual([
      "HUMAN_KINDS",
      "LEDGER_EVENTS",
      "Ledger/0",
      "RISKS",
      "STATUSES",
      "VERSION",
      "agentText/1",
      "canonical/1",
      "effectiveRisk/1",
      "isRisk/1",
      "maxRisk/0",
      "redactValues/1",
      "statusLine/1",
    ]);
  });

  it("Ledger methods and getters, with arity", () => {
    const members = Object.getOwnPropertyNames(Ledger.prototype)
      .filter((n) => n !== "constructor")
      .sort()
      .map((name) => {
        const d = Object.getOwnPropertyDescriptor(Ledger.prototype, name)!;

        if (d.get || d.set) return `${d.get ? "get" : ""}${d.set ? "set" : ""} ${name}`;

        return `${name}/${(d.value as (...a: unknown[]) => unknown).length}`;
      });

    expect(members).toEqual([
      "get batch",
      "challenge/1",
      "confirm/2",
      "current/0",
      "decline/1",
      "endBatch/0",
      "export/0",
      "get/1",
      "import/1",
      "keep/1",
      "record/1",
      "register/2",
      "revert/1",
      "revertAll/0",
      "setActive/1",
      "startBatch/2",
      "summary/0",
      "toAgentText/0",
    ]);
    expect(Object.getPrototypeOf(Ledger.prototype)).toBe(EventTarget.prototype);
  });

  it("event names, statuses, human kinds and risks", () => {
    expect(LEDGER_EVENTS).toEqual(["change", "batchstart", "batchend", "human", "active"]);
    expect(STATUSES).toEqual([
      "done",
      "applied",
      "reverting",
      "reverted",
      "pending",
      "confirming",
      "confirmed",
      "declined",
      "failed",
      "expired",
    ]);
    expect(HUMAN_KINDS).toEqual(["revert", "keep", "confirm", "decline", "revert-all"]);
    expect(RISKS).toEqual(["read", "reversible", "irreversible"]);

    for (const list of [LEDGER_EVENTS, STATUSES, HUMAN_KINDS, RISKS]) expect(Object.isFrozen(list)).toBe(true);
  });

  it("the ledger dispatches only LEDGER_EVENTS", async () => {
    const seen = new Set<string>();
    const ledger = new Ledger();
    const dispatch = ledger.dispatchEvent.bind(ledger);
    ledger.dispatchEvent = (e) => {
      seen.add(e.type);

      return dispatch(e);
    };

    ledger.register("cart.add", { risk: "reversible", creates: true, apply() {}, revert() {} });
    ledger.register("order.place", { risk: "irreversible", apply() {} });
    ledger.startBatch("Reorder", { kind: "agent", name: "a", via: "api" });
    const t = { id: "t", label: "Eggs" };
    await ledger.record({ action: "cart.add", target: t, before: null, after: 1, summary: "Add" });
    await ledger.record({ action: "cart.add", target: t, before: 0, after: 1, summary: "Add", flag: { reason: "?" } });
    await ledger.record({ action: "order.place", target: t, after: 1, summary: "Order" });
    ledger.setActive(t);
    ledger.endBatch();
    ledger.keep(ledger.current()[1]!.id);
    await ledger.revertAll();
    expect([...seen].sort()).toEqual([...LEDGER_EVENTS].sort());
  });
});

// Type-level: the frozen shapes. `pnpm -r typecheck` fails on any change.
it("union types match their constant lists", () => {
  expectTypeOf<Status>().toEqualTypeOf<(typeof STATUSES)[number]>();
  expectTypeOf<HumanKind>().toEqualTypeOf<(typeof HUMAN_KINDS)[number]>();
  expectTypeOf<Risk>().toEqualTypeOf<(typeof RISKS)[number]>();
  expectTypeOf<LedgerEvent>().toEqualTypeOf<(typeof LEDGER_EVENTS)[number]>();
  expectTypeOf<ReviewSourceEvent>().toExtend<LedgerEvent>();
});

it("frozen shapes", () => {
  expectTypeOf<ChangeRecord>().toEqualTypeOf<{
    id: string;
    batch: string;
    seq: number;
    actor: Actor;
    intent: string;
    action: string;
    target: Target;
    before?: unknown;
    after: unknown;
    risk: Risk;
    summary: string;
    beforeText?: string;
    afterText?: string;
    flag?: { reason: string };
    status: Status;
    reviewed: boolean;
    at: number;
    expiresAt?: number;
    reversibleUntil?: number;
    revertedBy?: "person" | "cascade";
    declinedBy?: "person" | "cascade";
    error?: string;
    refs?: ExternalRef[];
  }>();
  expectTypeOf<StatusText>().toEqualTypeOf<{
    pending?(count: number): string;
    failed?(count: number): string;
    expired?(count: number): string;
    applied?(count: number, final: boolean): string;
    flagged?(count: number): string;
    reverted?(count: number): string;
    declined?(count: number): string;
    confirmed?(count: number): string;
    none?(): string;
  }>();
  expectTypeOf(core.statusLine).toEqualTypeOf<(s: Summary, text?: StatusText) => string>();
  expectTypeOf<ExternalRef>().toEqualTypeOf<{ kind: string; id: string }>();
  // 2026-12-05: optional `running` (a run carried to the next page). Additive.
  expectTypeOf<Ledger["import"]>().toEqualTypeOf<(records: ChangeRecord[], opts?: { running?: boolean }) => void>();
  expectTypeOf<Actor>().toEqualTypeOf<{
    kind: "agent" | "person";
    name: string;
    via: "webmcp" | "ui-sdk" | "mcp" | "api" | (string & {});
    operator?: string;
  }>();
  expectTypeOf<Target>().toEqualTypeOf<{ id: string; label: string }>();
  expectTypeOf<RecordInput>().toEqualTypeOf<{
    action: string;
    target: Target;
    before?: unknown;
    after: unknown;
    risk?: Risk;
    summary?: string;
    beforeText?: string;
    afterText?: string;
    flag?: { reason: string };
    expiresAt?: number;
    reversibleUntil?: number;
    refs?: ExternalRef[];
  }>();
  expectTypeOf<Handler>().toEqualTypeOf<{
    risk: Risk;
    apply?(record: ChangeRecord): void | Promise<void>;
    revert?(record: ChangeRecord): void | Promise<void>;
    creates?: boolean;
    escalate?(input: RecordInput): Risk | undefined;
    describe?(input: RecordInput): DisplayText;
    undoForMs?: number;
    canRevert?(record: ChangeRecord): boolean | string | Promise<boolean | string>;
  }>();
  expectTypeOf<Result>().toEqualTypeOf<{ ok: true } | { ok: false; reason: string }>();
  expectTypeOf<RevertAllResult>().toEqualTypeOf<
    ({ ok: true } | { ok: false; reason: string }) & { reverted: number }
  >();
  expectTypeOf<ReviewSource>().toEqualTypeOf<{
    readonly batch: Batch | null;
    current(): ChangeRecord[];
    summary(): Summary;
    revert(id: string): Promise<Result>;
    revertAll(opts?: { batch?: string }): Promise<RevertAllResult>;
    keep(id: string): Result | Promise<Result>;
    addEventListener(type: ReviewSourceEvent, listener: (event: Event) => void): void;
    removeEventListener(type: ReviewSourceEvent, listener: (event: Event) => void): void;
  }>();
});
