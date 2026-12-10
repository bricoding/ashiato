# `@ashiato/core` public API (frozen)

**Frozen on 2026-11-21** at the end of slice 3 (the "Ledger API frozen" gate in [SPEC.md](SPEC.md#work-breakdown)). This file lists everything `@ashiato/core` exports, plus the core types `@ashiato/elements` re-exports. Anything not listed here is internal.

The packages were renamed from the `@tidemark` scope to `@ashiato` on 2026-11-26, before anything was published. Only the package names changed (no export, member or type), so it is not a breaking change under the rules below.

The freeze is enforced by `packages/core/test/api.test.ts`. It holds hand-written lists of the runtime exports, the `Ledger` members with their arity, the event names and the value lists below, and type-level equality checks of the frozen shapes (run by `pnpm -r typecheck`). Any unplanned addition or removal fails it.

Rules and behaviour (policy, locks, cascades, timeouts, the state machine) are in [SPEC.md](SPEC.md#change-record-and-ledger-api). The types and their doc comments are in `packages/core/src/types.ts`. This file is the TypeScript API; the JSON shapes of records, events and views, and the rules for other surfaces, are the protocol's ([PROTOCOL.md](PROTOCOL.md), `protocol/*.schema.json`), and `packages/core/test/protocol.test.ts` checks that `export()` matches them.

## Exports

Runtime:

| Name | Kind | What |
| --- | --- | --- |
| `Ledger` | class | The ledger. Extends `EventTarget`. |
| `VERSION` | string | Package version. |
| `STATUSES` | frozen array | Every `Status`, in state-machine order. |
| `HUMAN_KINDS` | frozen array | Every `HumanKind`. |
| `RISKS` | frozen array | Every `Risk`, lowest first. |
| `LEDGER_EVENTS` | frozen array | Every event type a `Ledger` dispatches. |
| `agentText(summary)` | function | The text tools return to the model, from a `Summary`. Same as `ledger.toAgentText()`. |
| `statusLine(summary, text?)` | function | The status line for the person (D52, added 2026-11-26): what a host draws under the agent's reply, from the same `Summary` as `agentText`. `text` is the site's `StatusText` wording; English by default. |
| `redactValues(record)` | function | The default `export()` redaction (allow-list). |
| `canonical(value)` | function | Stable JSON (sorted keys, `undefined` dropped). Used for `Challenge.content`. |
| `isRisk(value)` | function | Type guard for `Risk`. |
| `maxRisk(...risks)` | function | The highest of the given risks (`"read"` for none). |
| `effectiveRisk({ risk, before })` | function | A reversible risk with no `before` becomes `"irreversible"`. |

Types: `Actor`, `Batch`, `Challenge`, `ChangeRecord`, `DisplayText`, `ExportOptions`, `ExternalRef`, `Handler`, `HumanDetail`, `HumanKind`, `LedgerEvent`, `LedgerOptions`, `RecordInput`, `Result`, `RevertAllResult`, `ReviewSource`, `ReviewSourceEvent`, `Risk`, `Status`, `StatusText`, `Summary`, `Target`, `Verify`.

`@ashiato/elements` re-exports these core types unchanged: `ReviewSource`, `ReviewSourceEvent`, `HumanKind`, `HumanDetail`. They are the same types, so they follow this freeze. The rest of the elements API (`connect`, `subscribe`, elements, states, parts, tokens) is governed by the theming contract and the manifest, not by this file.

## `Ledger`

```ts
new Ledger(opts?: LedgerOptions)

interface LedgerOptions {
  now?: () => number;              // default Date.now
  newId?: () => string;            // record and batch ids; default crypto.randomUUID()
  verify?: Verify;                 // the only way to confirm; without it confirm() always refuses
  stepTimeoutMs?: number;          // positive; otherwise the constructor throws
}
```

| Member | Returns | Notes |
| --- | --- | --- |
| `get batch` | `Batch \| null` | Copy of the current or last batch. |
| `register(action, handler: Handler)` | `void` | Once per action. Throws on a second registration, a missing or unknown `risk`, no `apply` (unless `read`) or no `revert` (for `reversible`). |
| `startBatch(intent, actor: Actor)` | `Batch` | Ends a running batch first. Drops `actor.operator`. |
| `endBatch()` | `void` | No-op if none is running. |
| `record(input: RecordInput)` | `Promise<ChangeRecord>` | Applies per policy. Throws (and stores nothing) without a running batch, in a final batch, for an unregistered action, an unknown risk, no summary, malformed `refs`, a duplicate id, a failed or timed-out `apply`, or a lock conflict with a confirm. |
| `revert(id)` | `Promise<Result>` | The person's undo. Refused past `reversibleUntil`, or when the handler's `canRevert` doesn't return `true`. |
| `revertAll(opts?: { batch?: string })` | `Promise<RevertAllResult>` | The person's "Undo all". Stops at a record past `reversibleUntil` or refused by `canRevert`, as at a failed undo. |
| `keep(id)` | `Result` | Marks a flagged applied record reviewed. |
| `challenge(id)` | `{ ok: true; challenge: Challenge } \| { ok: false; reason: string }` | Single use. |
| `confirm(id, proof: unknown)` | `Promise<Result>` | The only path to `confirmed`. |
| `decline(id)` | `Result` | |
| `get(id)` | `ChangeRecord \| undefined` | Copy. |
| `import(records: ChangeRecord[], opts?: { running?: boolean })` | `void` | Added 2026-11-26 (D48); `opts.running` added 2026-12-05. Loads full stored records into a fresh ledger. Once per ledger, before any record or running batch, after `register`. Fires no events. Throws, and stores nothing, on an unregistered action, a duplicate id or seq, or a record the policy couldn't have made (risk below the registered one, reversible with no `before`, a status its risk can't have). `reverting` comes back `applied`, `confirming` comes back `failed` with error "interrupted"; never `confirmed`. The latest record's batch becomes `batch`, with `running: false`, or `running: true` when `opts.running` is `true` and the batch isn't final (a run carried to the next page; new records join it). New records continue after the highest `seq`. A reversible record's `reversibleUntil` becomes the earlier of the stored value and `at + undoForMs` of the handler registered now. |
| `current()` | `ChangeRecord[]` | Latest batch plus undecided records from earlier ones, in record order. Copies. |
| `summary()` | `Summary` | Counts over `current()`. |
| `toAgentText()` | `string` | `agentText(summary())`. |
| `export(opts?: ExportOptions)` | `ChangeRecord[]` | Redacted by `redactValues` unless `opts.redact` is given. `opts.batch` selects one batch; default is `current()`. |
| `setActive(target: Target \| null)` | `void` | Fires `active`. |

Undo limits apply to the record the person undoes (and, for `revertAll`, to each record it reaches in turn). A cascade from an undone `creates` action reverts or declines later records on the same target without checking their own `reversibleUntil` or calling their `canRevert`: their handlers are not called either.

Plus `addEventListener`, `removeEventListener` and `dispatchEvent` from `EventTarget`. Calling `dispatchEvent` from outside is not supported.

### Events

Every event is a `CustomEvent` whose `detail` is a copy. Event details are **not** redacted.

| Type | `detail` | When |
| --- | --- | --- |
| `change` | `ChangeRecord` | A record was added or its status, `reviewed` or `error` changed. |
| `batchstart` | `Batch` | `startBatch()`. |
| `batchend` | `Batch` (`running: false`) | `endBatch()`, a new `startBatch()`, or a confirm ending its batch. |
| `human` | `HumanDetail` | After a person action succeeded, once all its `change` events have fired. A refusal fires nothing. |
| `active` | `Target \| null` | `setActive()`. |

```ts
type HumanDetail =
  | { kind: "revert" | "keep" | "confirm" | "decline"; record: ChangeRecord }
  | { kind: "revert-all"; batch: string; records: ChangeRecord[]; failed?: { record: ChangeRecord; reason: string } };
```

## Value sets

```ts
type Risk = "read" | "reversible" | "irreversible";                                   // RISKS
type Status = "done" | "applied" | "reverting" | "reverted" | "pending" | "confirming"
            | "confirmed" | "declined" | "failed" | "expired";                       // STATUSES
type HumanKind = "revert" | "keep" | "confirm" | "decline" | "revert-all";           // HUMAN_KINDS
type LedgerEvent = "change" | "batchstart" | "batchend" | "human" | "active";        // LEDGER_EVENTS
type ReviewSourceEvent = "change" | "batchstart" | "batchend";
```

## Records and results

```ts
interface ChangeRecord {
  id: string; batch: string; seq: number;
  actor: Actor;                       // { kind: "agent" | "person"; name; via: open string; operator? }
  intent: string; action: string;
  target: Target;                     // { id; label }
  before?: unknown; after: unknown;
  risk: Risk;
  summary: string; beforeText?: string; afterText?: string;
  flag?: { reason: string };
  status: Status; reviewed: boolean; at: number;
  expiresAt?: number;
  reversibleUntil?: number;           // added 2026-11-26: can't be undone after this
  revertedBy?: "person" | "cascade"; declinedBy?: "person" | "cascade";
  error?: string;
  refs?: ExternalRef[];               // { kind: string; id: string }, set by adapters
}

interface RecordInput {               // any other key is ignored
  action: string; target: Target;
  before?: unknown; after: unknown;
  risk?: Risk;                        // can only raise the registered risk
  summary?: string;                   // required unless the handler's describe() gives it
  beforeText?: string; afterText?: string;
  flag?: { reason: string };
  expiresAt?: number;
  reversibleUntil?: number;           // added 2026-11-26: reversible records only; can only shorten undoForMs
  refs?: ExternalRef[];               // only kind and id kept; both non-empty strings or record() throws
}

type Result = { ok: true } | { ok: false; reason: string };
type RevertAllResult = Result & { reverted: number };  // ok: false with reverted > 0 = stopped part way
```

`export()` by default keeps ids, labels, display text, `risk`, `status`, `flag`, `reviewed`, times (`at`, `expiresAt`, `reversibleUntil`), `revertedBy`, `declinedBy`, `error` and `actor` without `operator`. It drops `before`, `after`, `refs` and `actor.operator`.

```ts
interface Handler {
  risk: Risk;
  apply?(record): void | Promise<void>;
  revert?(record): void | Promise<void>;
  creates?: boolean;
  escalate?(input: RecordInput): Risk | undefined;
  describe?(input: RecordInput): DisplayText;
  undoForMs?: number;                 // added 2026-11-26: sets reversibleUntil = at + undoForMs; 0 or more, else register() throws
  canRevert?(record): boolean | string | Promise<boolean | string>;  // added 2026-11-26: only true lets an undo run
}
```

`Batch`, `Challenge`, `Verify`, `Summary`, `ExportOptions` and `DisplayText` are as in `types.ts` and SPEC.md.

```ts
// statusLine's site wording (agent-text.ts). Each part is called only when its count is above zero;
// a missing part uses the English default; an empty string leaves that part out.
interface StatusText {
  pending?(count: number): string;
  failed?(count: number): string;
  expired?(count: number): string;
  applied?(count: number, final: boolean): string;
  flagged?(count: number): string;
  reverted?(count: number): string;
  declined?(count: number): string;
  confirmed?(count: number): string;
  none?(): string;              // nothing to say
}
```

## `ReviewSource`

The only surface `ashi-review` uses (decision D3). `Ledger` satisfies it; an MCP App supplies a proxy built on `export()` records and `tools/call`. It has no way to confirm, decline, record or challenge.

```ts
interface ReviewSource {
  readonly batch: Batch | null;
  current(): ChangeRecord[];
  summary(): Summary;
  revert(id: string): Promise<Result>;
  revertAll(opts?: { batch?: string }): Promise<RevertAllResult>;
  keep(id: string): Result | Promise<Result>;
  addEventListener(type: ReviewSourceEvent, listener: (event: Event) => void): void;
  removeEventListener(type: ReviewSourceEvent, listener: (event: Event) => void): void;
}
```

`ReviewSource` is implemented outside the core (proxies), so it is frozen from both sides: a change that would break an implementer is breaking even if it helps a consumer.

## What counts as breaking

**Breaking** (needs the process below):

- Removing or renaming any export, `Ledger` member, event type, record field, option or type.
- Changing a function's or method's parameters in a way that rejects a call that worked: a new required parameter, a narrower input type, a removed option.
- Widening an output union consumers switch on: a new `Status`, `HumanKind`, `Risk`, `HumanDetail` variant, `Result` variant, `Actor.kind` or `revertedBy`/`declinedBy` value.
- Narrowing or changing an output type or event `detail` shape (a field becoming optional, a type changing).
- A new required field on an input (`RecordInput`, `Handler`, `LedgerOptions`, `Verify`'s return) or on any interface others implement (`ReviewSource`, `Handler`).
- Adding a member to `ReviewSource`, unless it is optional, or adding a value to `ReviewSourceEvent`.
- Removing a field from the `export()` allow-list, or a change to a rule in SPEC.md that a correct site or adapter relies on (policy, the state machine, lock and cascade behaviour, "agents can't confirm").
- Making something that was refused succeed where the contract says it must be refused, or the reverse.

**Additive** (a minor version; update this file, SPEC.md and `api.test.ts` in the same change):

- A new export, `Ledger` method, optional option, or optional field on an output type (`ChangeRecord`, `Summary`, `Batch`).
- A new optional field on `RecordInput` (it is built from an allow-list, so old callers are unaffected).
- A new event type. Existing listeners are unaffected. Add it to `LEDGER_EVENTS`.
- Adding a field to the `export()` allow-list, if it is display data and not sensitive.

**Refusal reasons are not part of the API.** The `reason` strings of `Result`, `RevertAllResult` and `challenge()`, and the messages `record()`, `register()` and the constructor throw, are display text for people and may change in a minor version. Code must branch on `ok`, `reverted` and record `status`, never on the wording of a reason. If an adapter ever needs to tell refusals apart, add a separate code field, which is additive.

The wording of `toAgentText()` and of `statusLine()`'s default is not frozen either, but their rule is: neither ever describes pending, failed, expired or undone work as done, and `statusLine()`'s counts are `summary()`'s. Parts come in a fixed order, what isn't done first: pending, failed, expired, then applied, flagged, undone, declined and confirmed; a part whose count is zero is left out.

## How a breaking change is made after the freeze

1. Agree it with B first, with the reason and a migration note.
2. Bump the major version of `@ashiato/core`, and of `@ashiato/elements` if a re-exported type changes. (The packages are unpublished at 0.0.0; until the first publish, record the break in the plan and the changelog instead.)
3. In the same change: update `docs/SPEC.md`, the `ashiato-contract` skill, this file, and the expected lists and type checks in `packages/core/test/api.test.ts`. The snapshot is edited by hand, never regenerated, so the diff shows exactly what changed.
4. Note the break and its date in the plan for that slice.

## Decisions at the freeze (B, 2026-11-21)

1. **`mandate` became `refs`.** The AP2-specific `mandate?: string` is replaced by a protocol-neutral `refs?: { kind: string; id: string }[]`. AP2 uses `{ kind: "ap2-mandate", id }`. It is a list so two protocols can each add a reference to the same record without a core change, and so a later protocol never forces a single field to become a list (which would be breaking). The core never reads `kind`. `export()` drops `refs` by default, as it dropped `mandate`.
2. **No `reset()`.** A site that needs a clean ledger creates a new `Ledger` and calls `connect()` again, as the grocery example does. A `reset()` can be added later as a non-breaking addition.
3. Who owns undo after the session ends (superseded). It said: who owns undo after the session ends is decided in v1.1, the API is frozen without a persistence hook, and an `import()` of exported records or a site-endpoint adapter would be additive. **Superseded on 2026-11-26** by D48 in `docs/SPEC.md`: undo after the session is in v1, through `ledger.import()` plus `@ashiato/history` (the site's store), with two optional undo limits (`reversibleUntil` / `Handler.undoForMs`, and `Handler.canRevert`). See "Additions after the freeze".

## Additions after the freeze

All additive under the rules above; `test/api.test.ts` lists each one by hand.

| Date | Addition | Decision |
| --- | --- | --- |
| 2026-11-26 | `Ledger.import(records)` | D48 |
| 2026-11-26 | `ChangeRecord.reversibleUntil?`, `RecordInput.reversibleUntil?` (and in the `export()` allow-list) | D48 |
| 2026-11-26 | `Handler.undoForMs?`, `Handler.canRevert?` | D48 |
| 2026-12-05 | `Ledger.import(records, opts?: { running?: boolean })`: an optional second parameter | Run across pages (v2 test, run 7) |
