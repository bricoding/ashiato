# Ashiato spec

Nov 19, 2026 · bricoding

> **v2 (2026-12-03) narrows the scope.** Read [Version 2](#version-2-accepted-2026-12-03) first: it wins where it disagrees with later sections. On hold: the confirm ceremony (`ashi-confirm`, passkey and AP2 UI), `ashi-presence`, `@ashiato/history`, the screen-reader test infrastructure and the token report.

> Source of truth: this repo copy, `docs/SPEC.md` (since 2026-11-26, D55). The shapes and host rules are in [PROTOCOL.md](PROTOCOL.md); this spec keeps the reasons.

## Version 2 (accepted 2026-12-03)

v2 narrows Ashiato to undo and provenance. These decisions win over anything later in this spec. Parts on hold stay in the repo and still work, but are not in the default test run; their sections below describe v1.

- **D56. The pitch is undo and provenance.** Approval and payment consent are other products' jobs.
- **D57. The confirm ceremony is on hold.** `ashi-confirm`, the passkey pages, confirm-anywhere and AP2 UI. The ledger's `pending`, `challenge`, `confirm` and `decline` are unchanged, so agents still can't confirm.
- **D58. Ashiato is a public proof, not a product.** The deliverables are the library, the demo and the test results, for anyone who wants them.
- **D59. The site page is the main surface.** The MCP App and the sample MCP server keep working, with no new work. Their host rules stand: one panel per run at the end, each tool's text repeated in `structuredContent.text`, the host's theme.
- **D60. Undo runs during the run, until the order is placed.** `history`, receipts and reopening a run later are on hold. `remote` stays, private, for the sample MCP server.
- **D61. Three elements.** `ashi-mark`, `ashi-review`, `ashi-announcer`. `ashi-presence` (the "agent is working · Cart · Eggs" line) is on hold; the panel's "is working · 3 changes so far" heading covers it.
- **D62. Accessibility is a quality bar, not a pillar.** Someone who can't scan the page still learns what changed, once per run, and can reach every mark and Undo: semantic HTML, one live region, controls named with their item, automated checks, one manual VoiceOver pass per release. On hold: `verify-sr` and the NVDA run.
- **D63. The protocol stays internal** until a second implementer.
- **D64. A waiting order is never edited in place.** Any later cart change, by the person (D45) or the agent, cancels it, and the agent prepares a new one. The row says why ("cancelled because the cart changed", "replaced"). A passkey approves exactly one fixed order.
- **D65. A site may swap two glyphs in the panel and on its marks (2026-12-09).** The plain "changed" ring or dot, per action, and the "waiting for you" square. `ashi-review` exposes `change-<action>` (the action id with anything but letters, digits, `_` and `-` as `-`) only on a plain applied row, plus `item-gate`, `pin-glyph` and `pin-gate`; a mark's badge is light DOM already. The words, the stripes and the diamond for "check this" stay, so what a row says never rests on the site's icon. The CRM demo uses it.
- **D66. New default colours (2026-12-09).** Leaf green for "changed", mustard for "check this", soft red for "waiting for you", on ink-green panels; the pink, teal and violet-black defaults are gone. The page inks are mid tones so one value holds 3:1 on a white page and 4.5:1 on the panels. The confirm step's "Can't be undone" is sentence case in the panel font. Token names don't change; a site that set its own values sees no difference.

### Core decisions

Core decisions 1 to 10 stand, read through D57 and D61: one ledger as the source of truth; risk set by the site; no `before` means not reversible; agents can't confirm; `ashi-mark` in light DOM; tokens, states and parts; one live region; thin adapters; the harness panel never confirms; `connect()` with no global.

## Summary

A site-side ledger for agent actions. Every change an agent makes on your site is recorded with who did it, whether it can be undone, and whether the person agreed. The person can check and undo it wherever they are: in their chat, on their phone, in an email receipt, or on your site. Irreversible actions wait for a step only the person can complete. The `ashi-*` web components are the default way to draw it on your own pages.

Agents now act on sites through tools (WebMCP, MCP) and through the screen, and more and more of them work out of sight: a server-side MCP call, a background browser tab, an OS assistant. The person stays in a chat window, the OS or their phone, and may never load the site's UI during the run. Agent frameworks ship approval UI for the agent's own app, and backend tools keep audit logs. Nothing gives the *site* a standard, accessible way to answer three questions, where the person actually is, and later, when they come back:

- **Who did this?** Agent or person, and on whose behalf.
- **Can I take it back?** Undo for anything reversible, in place, in a batch review, or after the session.
- **Did I agree?** Proof the person, not the agent, approved anything irreversible.

The bet is that a record of what changed, and a gate the agent can't pass, are needed wherever the person is. Whether an agent calls a tool or clicks a button, and whether the person watches the site or a chat, they still have to see, approve and undo what it did. So the product is the part that works without a page: the site-side ledger, the risk policy, the gate and the records it hands to other surfaces (decision D46, 2026-11-26). A working prototype exists: `examples/grocery`, which runs on the packages.

## Goals and non-goals

v1 succeeds if one real site records every agent change, and the person can review, undo and confirm it from at least one surface that isn't the site's page, with a passing accessibility test.

**Goals for v1**

- A framework-free ledger and change-record schema any site can adopt, with the risk policy and the gate.
- A platform-neutral protocol (version 0.1, [PROTOCOL.md](PROTOCOL.md)) with JSON Schemas in `protocol/`, so agent hosts, browsers and OS assistants can draw the records themselves. The packages are its reference implementation.
- Undo after the session: records kept in a store the site owns, a run reopened later into a ledger, and receipts (D48, D49).
- Five web components as the site's renderer: `ashi-mark`, `ashi-review`, `ashi-confirm`, `ashi-presence`, `ashi-announcer`.
- A published theming contract: tokens, custom states, parts.
- A WebMCP bridge that records every tool call automatically.
- A verification harness that proves the agent view and the screen-reader view match.
- Works in React, Vue and plain HTML with no wrapper code.

**Non-goals for v1**

- Summarizing tasks that cross several sites. That belongs to the harness.
- Detecting agents that drive the screen. Ashiato records what comes through tools; screen-driving agents stay unattributed.
- Serving agents a different UI from people.
- Its own payment consent protocol. `ashi-confirm` is the UI for an AP2 mandate, not a replacement.
- A backend audit store. The ledger can write its records to a store the site owns (D49); Ashiato ships that seam and a reference in-memory store, not a database. Storage, retention and encryption are the site's.

## Users and stories

Six users, each with a story v1 must pass.

| User | Story | v1 passes when |
| --- | --- | --- |
| Person delegating | Asks an agent to reorder groceries. Oat milk is out of stock and the agent swaps it. | The swap is flagged at the top of review and caught in seconds. |
| Person reviewing a batch | An agent updates 40 CRM records. One is wrong. | One diff view; undo one record without undoing the rest. |
| Screen-reader user | An agent fills a 25-field form while they are on the page. | Focus does not move; one summary announcement; a jump to the fields that need review. |
| Agent | Tries to place the order itself. | The tool returns "waiting for the person"; the agent cannot report it as done. |
| Site team | Ships Ashiato across a React site, a Vue admin and a vendor widget. | Sets tokens once; agent states look the same in all three. |
| Coding agent | Builds a new approval screen for the site. | Reads the token and state manifest and uses them, without inventing styles. |

## Architecture

Nothing reads the DOM to work out what happened: inputs write records, the policy decides what applies, and every surface renders the same records.

- **Inputs:** WebMCP tools (every call writes a record), UI SDK events (changes with source "agent"), MCP and server APIs (headless agents).
- **Core:** Ledger (one record per action) and risk policy (read: log only; reversible: apply and mark; irreversible: hold for the person).
- **Surfaces** are renderers of one record stream:
  - the site's own pages, drawn by the `ashi-*` components: the run page (mark, review, confirm); the standalone confirm page (D50, built in `examples/mcp-server`); the history page (D49);
  - the agent host: text (the tool result the model reads; the status line the host shows, D52), its own UI drawn from the protocol's view, or the MCP App (same review, no confirm);
  - the person's devices: confirm channels that open the site's own confirm page (D50: a link, and "Send to my phone" in the sample; QR codes, push and AP2 are not built);
  - after the fact: receipts in email and other places with no script, and the history page (D49).
- **Protocol:** the records, events and views as JSON, with the rules a host that draws them follows ([PROTOCOL.md](PROTOCOL.md), D51). Surfaces Ashiato doesn't ship read it, not our code.
- **Verification** wraps all of it: a scripted agent run plus an accessibility snapshot diff, in CI.

Because every surface reads one ledger, they cannot disagree about what is pending or done.

**Where the ledger lives.** Out of sight, on the site's server (D47). When the agent acts on the site's backend (an MCP server, headless agents), the ledger that records its calls lives on the server, one per person or session, never one shared by every user. This is the main path: a ledger in a page dies with the tab, and its nonce is browser-made. In a page (WebMCP with the person watching, the grocery example) the `Ledger` can be in the page, and the elements bind to it directly. `@ashiato/remote` (WP9a) connects the two: on the server, `remote(ledgerFor, opts)` is a request handler that streams that session's ledger to the person's own page and takes their undo, keep, confirm and decline; in the page, `remoteLedger(url)` is a `LedgerSource` proxy the elements bind to like a `Ledger`. A second page of the same session sees the same records and events. Agents reach the server ledger only through the site's own tools; the handler has no route that records, registers or starts a run, and `confirm` still needs the site's `verify` to accept a proof on the server.

## Change record and ledger API

Every agent action becomes one record before it touches the UI; components only render records. The full types are in `packages/core/src/types.ts`; this section is the contract.

```ts
type Risk = "read" | "reversible" | "irreversible";
type Status = "done" | "applied" | "reverting" | "reverted"
            | "pending" | "confirming" | "confirmed" | "declined" | "failed" | "expired";

interface ChangeRecord {
  id: string;               // random; handlers use it as the idempotency key
  batch: string;            // one agent run
  seq: number;              // order within the ledger
  actor: { kind: "agent" | "person"; name: string; via: "webmcp" | "ui-sdk" | "mcp" | "api";
           operator?: string };  // operator: set only by the Web Bot Auth adapter
  intent: string;           // the person's words: "Reorder my usual groceries"
  action: string;           // "cart.substitute"
  target: { id: string; label: string };
  before?: unknown;         // required when risk = "reversible"
  after: unknown;
  risk: Risk;
  summary: string;          // "Swapped oat milk for almond milk"; used in accessible names
  beforeText?: string;      // "2 × Oat milk"
  afterText?: string;       // "2 × Almond milk"
  flag?: { reason: string };// a judgment call to check; the site writes the reason
  status: Status;
  reviewed: boolean;
  at: number;
  expiresAt?: number;       // a pending record can't be confirmed after this
  reversibleUntil?: number; // a reversible record can't be undone after this
  revertedBy?: "person" | "cascade";
  declinedBy?: "person" | "cascade";
  error?: string;           // why a confirmed action failed
  refs?: { kind: string; id: string }[];  // references in other systems, set by adapters,
                                          // e.g. { kind: "ap2-mandate", id }; the core never reads kind
}
```

**Risk belongs to the site.** Each action is registered once with the lowest risk it can have. A call can raise risk (or the action's `escalate` can, e.g. a transfer over a threshold or to a new payee) but never lower it. An unregistered action is refused, reads included.

**Confirming needs proof.** The site passes a `verify` function when it creates the ledger. `challenge(id)` issues a single-use nonce and the canonical JSON of `{ action, target, after }`, exactly what is being confirmed. `confirm(id, proof)` hands both to `verify`, which checks the proof, e.g. a WebAuthn assertion verified on the site's server. In-page JavaScript can forge anything client-side, so the real gate is the server checking that assertion (or an AP2 mandate signature) before it carries out the action. The ledger's job is to never show `confirmed` without a verified proof. With no `verify`, nothing can be confirmed.

Rules the ledger enforces:

- No `before` means not reversible: the record is held as irreversible. So is a reversible call to an action with no `revert`.
- `confirm` is refused without a challenge, without a verified proof, or after `expiresAt`. The challenge is used up either way. Status is not revealed to a caller without a challenge.
- Handlers may be async. While one runs, the record is `reverting` or `confirming`, and a second action on it is refused. A failed undo leaves the record `applied` and returns the reason. A failed confirm leaves it `failed`; the person can retry with a new challenge or decline.
- Handlers and `verify` must settle. Without `stepTimeoutMs`, a step that never settles holds its record in `reverting` or `confirming`, and holds its lock (below), for good. With `stepTimeoutMs`, the ledger gives up on a step after that long and releases its lock. A timed-out undo is refused ("Undo failed: timed out") and the record stays `applied`. A timed-out `verify` is refused ("Verification timed out. Try again.") and the record goes back to what it was, because nobody knows yet whether the proof was good. A timed-out `apply` at confirm leaves the record `failed` with error "timed out". A timed-out agent change throws and stores nothing. The ledger can't cancel the step itself, which may still finish on the site, so handlers must use the record id as their idempotency key.
- Steps that could cut across each other never run at the same time. Only handler steps take a lock. A running undo covers its record and the later records its cascade can still change (applied records in a final batch are out of its reach), plus the batches of the records it could revert. A running confirm covers its record and its batch. An agent change whose `apply` is running covers its record and its batch. A step is refused if a running step covers one of its records, or if one of the two is a confirm and the other covers the confirm's batch (the confirm would make that batch final). A refused person action returns "Another action on this is still running. Try again when it finishes.", and the challenge is used up either way. A refused agent change throws ("The person is confirming an action in this run…") and stores nothing. This includes a confirm's own `apply` recording a follow-up change in its batch, which is intended: the batch is about to be final.
- `decline`, `keep` and `challenge` are synchronous and take no lock. That is safe: `decline` of a record a running undo would cascade to only settles it first (`declinedBy: "person"`), and `keep` on an applied record changes no status.
- An agent change is refused once its batch is final, including from a listener reacting to the `confirmed` event that made it final.
- Undo cascades only from actions registered with `creates: true`, to later records on the same target: `applied` ones are marked reverted, `pending` ones declined. All state changes finish before any event fires.
- Confirming ends its batch, and every other record in that batch becomes final. Changes in a later run can still be undone.
- Starting a run ends one still running. Pending and failed records stay in view (`current()`, `summary()`, agent text) until the person decides.
- Person actions return a `Result` with a reason when refused, and a refusal fires no event. `keep` only works once, on a flagged applied record.
- `revertAll({ batch? })` is the person's "Undo all". It reverts the `applied` records of one batch (default: the latest), newest first, so later edits unwind before the creates they depend on. It takes one lock covering the union of what each single undo would cover, and normal lock rules apply against other running steps. `stepTimeoutMs` applies to each handler step. Cascades apply as for `revert`; a record an earlier cascade already reverted is skipped, not refused. It stops at the first failed or timed-out undo: that record stays `applied`, and what it already reverted stays reverted. It is refused while that batch is running ("The agent is still working on this run. Try again when it finishes."), when the batch is final, or when there is nothing to undo ("Nothing to undo"). It returns `{ ok, reason?, reverted }`, where `reverted` counts the records this call reverted, cascades included; `ok: false` with `reverted > 0` means it stopped part way. If it reverted anything it fires exactly one `human` event, kind `revert-all`, after all state has settled and after the `change` events.
- `refs` keeps only `kind` and `id` of each entry, both non-empty strings; anything else throws and stores nothing. It is a list so that two adapters (say AP2 and an agent-to-company protocol) can each add their own reference without a core change.
- Records are built from an allow-list of input fields. Every record a caller, handler or listener gets is a copy. Records must be plain data: class instances arrive as plain objects, and functions throw.
- `export()` redacts with an allow-list by default: ids, labels and display text; no `before`, `after`, `refs` or `actor.operator`. Event details are not redacted, so adapters must use `export()`. Display text should be site-written through `describe`.
- **Undo after the session** (D48, 2026-11-26). `import(records)` loads full stored records (from `export({ redact: r => r })` or `@ashiato/history`'s store) into a fresh ledger, so the person can come back later and undo or decide. It runs once per ledger, only before any record or running batch, after the site has registered its handlers (handlers come from the site's code, never from storage). It fires no events. It throws, and stores nothing, on an unregistered action, a duplicate id or seq, or a record the policy couldn't have made: a risk below the registered one, a reversible record with no `before`, or a status its risk can't have. A record without `before` imports as it was recorded and stays irreversible. Statuses come back as stored except in-progress ones a crash left unknown: `reverting` comes back `applied` (handlers are idempotent by record id, so the person can retry) and `confirming` comes back `failed` with error "interrupted" (the person retries with a new challenge or declines). Never `confirmed`. The latest record's batch becomes the ledger's batch, not running; a batch with a `confirmed` record stays final. **A run across page loads** (2026-12-05): with `import(records, { running: true })` the batch comes back running (never when final), new records join it, and it ends like any run (`endBatch()`, a new `startBatch()`, or a confirm). It is for a site whose pages load in full: the same run, in the same tab, seconds later. It is not reopening a run later (on hold, D60); the site drops a stored run after a short time (the Shopify example: 30 minutes). New records continue after the highest `seq`. The handler's `undoForMs` applies to imported records as it does in `record()` (the earlier of the stored `reversibleUntil` and `at + undoForMs`). The sweep runs as usual, so pending records past `expiresAt` expire on the first read. Every pending irreversible action should carry an `expiresAt` (the examples use 24 hours); `import()` doesn't invent one.
- **Undo limits.** `reversibleUntil` (on the call, or from the action's `undoForMs` counted from `at`; with both, the earlier) bounds a reversible record's undo. Past it, `revert` refuses ("This can no longer be undone."), the record stays `applied`, and `ashi-review` shows it as final. `canRevert(record)`, sync or async, runs before the undo handler under the undo's lock and within `stepTimeoutMs`; only `true` lets the undo run, a string refuses with that reason, `false` or a throw refuses. A refusal fires no event. `revertAll` treats a record past its limit or refused by `canRevert` as it treats a failed undo: it stops there. Neither limit applies to records a cascade reverts.

```ts
class Ledger extends EventTarget {
  constructor(opts?: { now?; newId?; verify?; stepTimeoutMs? });
  register(action, { risk, apply?, revert?, creates?, escalate?, describe?, undoForMs?, canRevert? }): void; // once per action
  import(records, opts?: { running?: boolean }): void; // once, into a fresh ledger: stored records, no events
  startBatch(intent, actor): Batch;
  endBatch(): void;
  record(input): Promise<ChangeRecord>;  // applies per policy; needs a running batch
  revert(id): Promise<Result>;
  revertAll({ batch? }?): Promise<Result & { reverted: number }>; // "Undo all": newest first, one lock, one human event
  keep(id): Result;                      // marks a flagged record reviewed
  challenge(id): { ok, challenge } | { ok: false, reason };
  confirm(id, proof): Promise<Result>;
  decline(id): Result;
  get(id): ChangeRecord | undefined;
  current(): ChangeRecord[];             // latest batch + undecided records from earlier ones
  summary(): Summary;
  toAgentText(): string;                 // what the finish tool returns to the model
  export({ batch?, redact? }): ChangeRecord[]; // for storage, MCP Apps, the harness
  setActive(target | null): void;        // fires "active"
}
// events: change, batchstart, batchend, human, active
// change: detail is a record copy. human: detail is
//   { kind: "revert" | "keep" | "confirm" | "decline", record }
//   { kind: "revert-all", batch, records /* reverted, in order, cascades included */, failed?: { record, reason } }
```

Two texts come from the same `summary()`, so they can never disagree (D52, 2026-11-26): `agentText(summary)` (`toAgentText()`) is for the model, and `statusLine(summary, text?)` is the person's status line, the one a host draws under the agent's reply in its own UI ("1 action is waiting for you to confirm. It is not done. 3 changes applied. You can undo any of them."). Both are pure and state counts only, never agent-supplied text. `statusLine` puts what isn't done first (pending, failed, expired), then applied, flagged, undone, declined and confirmed, and skips a part whose count is zero. `text` is the site's `StatusText`: one function per part (`pending(n)`, `applied(n, final)`, …, `none()`), English by default, an empty string leaving that part out. The rule for both, and for any site wording: never describe pending, failed, expired or undone work as done.

### Status state machine

Each record moves through these statuses. `new` means "not in the ledger yet". Any change not in this table is a bug. `packages/core/test/model.ts` holds the same table as data, and a test keeps the two in step.

```mermaid
stateDiagram-v2
  [*] --> done: record (read)
  [*] --> applied: record (reversible, apply ok)
  [*] --> pending: record (irreversible / no before)
  applied --> applied: keep
  applied --> reverting: revert / revertAll
  reverting --> reverted: undo ok
  reverting --> applied: undo failed / timed out
  applied --> reverted: cascade
  pending --> confirming: confirm
  failed --> confirming: confirm (retry)
  confirming --> pending: not verified / timed out
  confirming --> failed: not verified / apply failed or timed out
  confirming --> expired: verified too late
  confirming --> confirmed: verified, apply ok
  pending --> declined: decline / cascade
  failed --> declined: decline / cascade
  pending --> expired: sweep
  failed --> expired: sweep
  done --> [*]
  reverted --> [*]
  declined --> [*]
  confirmed --> [*]
  expired --> [*]
```

| From | To | Trigger |
| --- | --- | --- |
| `new` | `done` | record(): read action |
| `new` | `applied` | record(): reversible, has before and revert(), apply() succeeded |
| `new` | `pending` | record(): irreversible, or no before, or no revert() |
| `applied` | `applied` | keep(): flagged and not yet kept (sets reviewed) |
| `applied` | `reverting` | revert(), or revertAll() for each applied record of its batch, newest first: batch not final, no overlapping step (revertAll: batch not running) |
| `reverting` | `reverted` | revert() handler succeeded |
| `reverting` | `applied` | revert() handler failed or timed out (revertAll stops there); or import() of a record stored while reverting |
| `applied` | `reverted` | cascade: an earlier creates action on the same target was undone; batch not final |
| `pending` | `confirming` | confirm(): challenge issued, no overlapping step |
| `failed` | `confirming` | confirm(): retry with a new challenge |
| `confirming` | `pending` | verify did not return true, or timed out (came from pending) |
| `confirming` | `failed` | verify did not return true or timed out (came from failed), or apply() failed or timed out; or import() of a record stored while confirming (error "interrupted") |
| `confirming` | `expired` | verified, but past expiresAt |
| `confirming` | `confirmed` | verified, in time, apply() succeeded; ends its batch if running, batch becomes final |
| `pending` | `declined` | decline(), or cascade |
| `failed` | `declined` | decline(), or cascade |
| `pending` | `expired` | sweep: past expiresAt (runs before every person action and every read of the view) |
| `failed` | `expired` | sweep: past expiresAt |

In-progress statuses are `reverting` and `confirming`. Terminal statuses are `done`, `reverted`, `declined`, `confirmed` and `expired`. Undecided records (`pending`, `confirming`, `failed`) are carried into every later view.

Batch boundaries are not statuses, but they gate the table. `startBatch` ends a running batch. A `confirmed` record ends its batch if that batch is still running, and makes the whole batch final: no `applied → reverting` and no cascade `applied → reverted` in it again. No agent change is recorded into it either. An undo's cascade covers the records that exist when the undo starts; for `revertAll`, when the call starts. A change recorded while it runs counts as recorded after it. The sweep runs at the start of every person action and every read of the view (`current`, `summary`, `toAgentText`, `export`). An expiry it finds fires a `change` event even when the call that triggered the sweep is refused.

**Invariants, and how they are checked.** `packages/core/test/state-machine.test.ts` drives a real `Ledger` with generated runs (fast-check, random seeds; `FC_SEED` replays one). Handlers and verifiers there are sync or async, and fail, throw or never settle on a script (the ledger runs with `stepTimeoutMs`). One property runs each call to completion and compares every status, outcome and view against a reference model. The other lets calls overlap, with fast-check's scheduler choosing the order in which handler steps finish. Both check the following on every event and once everything has settled, and each must take every transition in the table. When calls run one at a time, none may be refused as busy.

1. Nothing reaches `confirmed` without a challenge from `challenge(id)` plus a proof that `verify` returned exactly `true` for. Each challenge reaches `verify` at most once.
2. A batch with a `confirmed` record gets no successful revert afterwards, and no agent change lands in it. No undo whose cascade reaches a batch, and no agent change in it, runs while a confirm in that batch is in flight.
3. Every status change is an edge of the table. So `done` and the terminal statuses have no way out.
4. An irreversible record's `apply` runs only while it is `confirming` with an accepted proof, never twice at once, and never after it succeeded. A step abandoned at `stepTimeoutMs` no longer counts as running. A reversible record's `apply` runs once, in `record()`.
5. Once every call has settled (hung steps included, through `stepTimeoutMs`), no record is in an in-progress status and no lock is left: every `applied` or undecided record can be acted on again.
6. A refusal (a `{ ok: false }` returned before the record enters an in-progress status) fires no event other than sweep expiries. `human` events match successful calls one to one; for `revertAll`, one event per call that reverted anything, listing exactly the records it reverted. Run one at a time, its `reverted` count matches the model's.
7. Undecided records are in `current()`, and `summary()` counts them (`pending` includes `confirming`). Agent text never hides pending work.
8. After a create is undone, every later record on its target that existed when the undo started is settled: terminal, or `applied` in a batch that was already final when the undo started. Nothing outside that starting scope is ever marked `revertedBy` or `declinedBy: "cascade"`.

Undo that only works for a time (`reversibleUntil`) and undo preconditions for conflicting edits (`canRevert`) are in v1 (D48, above). One property in `state-machine.test.ts` also exports every record, imports them into a fresh ledger and carries on, at random points of a run, and must still match the model.

Not in v1 yet, but the schema leaves room: approval by more than one person, explicit dependencies between records, and post-confirm outcomes such as partial fills.

## Component APIs

Five components, each reading the ledger and nothing else. Only `ashi-mark` and `ashi-announcer` use light DOM.

| Component | Job | DOM | Key attributes | States |
| --- | --- | --- | --- | --- |
| `ashi-mark` | Marks a changed item in place | Light | `target`, `ledger`, `badge="none"` | `agent-applied`, `agent-flagged`, `agent-active`, `reviewed` |
| `ashi-review` | Batch diff with keep and undo | Shadow | `surface="site\|harness"`, `confirm`, `confirm-href`, `heading-level`, `ledger`, `actions="none"`, `review-href`, `collapsible`, `folded` | `has-flagged`, `running` |
| `ashi-confirm` | Gate for irreversible actions, with step-up verification | Shadow | `record`, `verify="passkey\|ap2"`, `ledger` | `pending`, `verifying` |
| `ashi-presence` | Shows an agent is working, and where. Visual only | Shadow | `scope`, `ledger` | `active` |
| `ashi-announcer` | The page's single live region | Light | `politeness`, `min-gap-ms`, `ledger` | none |

Behaviour rules:

- `ashi-review` pins the records that need the person (flagged reversible records still applied, and undecided irreversible ones) in a short list at the top, and shows every non-read record in one trail in the order the agent made them, with the reads between two changes grouped into one counted step.
- `ashi-review` with `surface="harness"` never confirms. It deep-links to the site's `ashi-confirm`.
- `ashi-presence` is never a live region. Only `ashi-announcer` speaks, so nothing is announced twice.
- `ashi-announcer` stays silent during a run, sends one summary at `batchend`, then one line per human action. An "Undo all" (`revert-all`) is one action and one line: by default "Undid 8 changes.", plus "Couldn't undo <summary>." if it stopped part way. `announce.human(kind, record, detail)` gets the ledger's `human` event detail as its third argument; for `revert-all`, `record` is the first record reverted and `detail.records` holds them all. When a `ashi-review` on the same ledger name reports a refused or failed undo, keep or Undo all (`ashi-review-refused`), it says one line through the same queue: by default "Couldn't undo: <summary>. <reason>", "Couldn't keep: <summary>. <reason>" or "Undo all didn't run: <reason>", worded by `announce.refused(kind, reason, record?)`. A partial Undo all is not reported twice: its `revert-all` line already names what stayed.
- Every action button's accessible name includes the item: "Undo: Swapped oat milk for almond milk". In `ashi-review`, rows whose summaries are the same get " (1)", " (2)"… in their text and in every control's name, numbered in the order the agent made them; a summary used once gets no number.

**Connecting elements to a ledger.** There is no global. A site calls `connect()` once at startup; elements find their ledger through it.

```ts
import { connect } from "@ashiato/elements"; // importing defines the elements and adopts their styles

const disconnect = connect(ledger, {
  name: "admin",                                   // optional: binds only elements with ledger="admin"
  markText: records => "Added by agent",           // optional: ashi-mark badge text (default "Changed by agent")
  review: {                                        // optional: ashi-review text, site-written (see below)
    reversibleNote: "Everything here can be undone until checkout.",
    finalNote: "Order placed. These changes are final.",
    gotoLabel: record => "Review order",
    harnessLink: record => "Confirm on Fresh Market",
  },
  confirm: {                                       // ashi-confirm: the site's passkey options and text
    passkey: async (challenge, record) => requestOptionsFromServer(record.id, challenge), // required for verify="passkey"
    title: record => "Your agent prepared this order",
    summary: record => "2 items. Total $6.78, delivered Saturday",
    items: record => ["1 × Greek yogurt ($4.79)", "1 × Bananas ($1.99)"], // optional list, from the frozen `after`
    actionLabel: record => "Place order · $6.78",  // accessible name adds ": <summary>"
    verifyNote: "Verify it's you with your passkey. Your agent can't do this step for you.",
    outcome: record => record.status === "confirmed" ? "Order placed." : "Nothing was ordered.",
  },
  presence: {                                      // ashi-presence text
    working: (batch, active, scope) => `${batch.actor.name} is working in ${scope}`,
    finished: (summary, batch) => `${batch.actor.name} finished`,
    idle: "No agent here",
  },
  announce: {                                      // optional: ashi-announcer text, site-written
    batch: (summary, batch) => `${batch.actor.name} made ${summary.applied} changes to your cart.`,
    human: (kind, record, detail) =>                // kind: revert | keep | confirm | decline | revert-all; "" says nothing
      detail.kind === "revert-all" ? `Removed ${detail.records.length} items.` : `Undone: ${record.summary}.`,
    refused: (kind, reason, record) =>             // kind: revert | keep | revert-all; record absent for revert-all
      `Couldn't ${kind === "keep" ? "keep" : "undo"} ${record?.summary ?? "all changes"}. ${reason}`,
  },
});
```

- `connect(source, options)` takes a `LedgerSource`, a structural type declared in `@ashiato/elements` (decision D25, 2026-11-22). A `Ledger` satisfies it unchanged (a type test checks), and so does `remoteLedger(url)` from `@ashiato/remote`. It is everything the five elements use and nothing else: `ReviewSource`'s members (`batch`, `current()`, `summary()`, `revert`, `revertAll`, `keep`), plus `get(id)`, `challenge(id)`, `confirm(id, proof)` and `decline(id)`, and listeners for `LedgerSourceEvent` (`change`, `batchstart`, `batchend`, `human`, `active`; each a `CustomEvent` whose `detail` is as the ledger's). `challenge` and `decline` (like `keep`) may return a promise, since a proxy waits for the server; `ashi-confirm` and `ashi-review` await them.
- Calling `connect()` again with the same name swaps the source; bound elements rebind. A stale `disconnect()` does nothing.
- `subscribe(host, events, fn)` is the same binding for a site's own elements: `fn(binding)` runs now, on every swap and on each listed `LedgerSourceEvent`. `binding` is a `Binding`: `{ source, ledger, options, active }`. `source` is what was connected and what the elements read; `ledger` is the same object when it is a `Ledger`, else `null` (a remote proxy); `active` is the target from the last `active` event. This changed the elements API on 2026-11-22 (`Binding.ledger` was always a `Ledger`); the elements API is not frozen and not published.
- `setState(internals, el, name, on)` sets a custom state and its `data-state-*` mirror.

**`ashi-mark`.** Marks only `applied` records on its `target` (from `ledger.current()`); pending, declined and reverted work leaves no mark. `agent-applied` and `agent-flagged` are exclusive: flagged wins until the person keeps the change, then the mark shows `agent-applied` plus `reviewed`. `agent-active` follows the active target. By default it appends a light-DOM `<span class="ashi-mark-badge">` as its last child with the provenance text plus a fixed suffix (" · check this" when flagged, " · you kept this" when reviewed); a brand can change `markText`, never the suffixes. `badge="none"` keeps the states and draws nothing, for a site that renders its own text label; the verification test checks that a text label exists either way.

**`ashi-announcer`.** Holds one visually hidden region (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`; `role="alert"` and `assertive` with `politeness="assertive"`). It listens only to the ledger's `batchend` and `human` events and, on its document, to `ashi-review-refused` from a `ashi-review` bound to the same ledger name (its `ledger` attribute, or the default), and queues messages at least `min-gap-ms` apart (default 700), and re-sets repeated text so it is read again. A line answering the person (a `human` event or a refusal) waits until the page's other live regions (a store theme's cart count, say) have been quiet for 600 ms, and never more than 2 s after the action (run 8 A). Each message is also dispatched as a bubbling, composed `ashi-announce` event whose `detail` is the text. A second announcer bound to the same ledger renders no region, warns, and takes over only if the first leaves.

**`ashi-review`.** The batch diff, in shadow DOM. It reads only a `ReviewSource` (exported by `@ashiato/core` and re-exported by `@ashiato/elements`): `batch`, `current()`, `summary()`, `revert`, `revertAll`, `keep`, and `change`/`batchstart`/`batchend` listeners. `Ledger` satisfies it (a type-level test checks), and the MCP App bundle passes a proxy (`@ashiato/mcp-app`). It never confirms, declines or records.

- **Pinned and trail:** under the title, a pinned list ("Needs you", site text `review.pinTitle`; it covers a flagged change and a held order alike, so it carries no count, which the sub-line gives; a real heading one level below the title, shown only when it has entries) holds one button per record that needs the person: a flagged reversible record still `applied`, or an irreversible record that is `pending` or `failed`. Each entry's text is the site's `review.pinned(record)` (default: the record's summary) and is also its accessible name. Entries for irreversible records come first, then flagged ones, each kind in `seq` order. It has no Keep, Undo or go-to-confirm control of its own. Activating an entry scrolls its step into view in the panel and moves focus to that step's row; nothing else moves focus. The pinned list stays in view while the trail scrolls, and an entry leaves it when its record no longer needs the person.
- Below it, the trail: an ordered list of every non-read record in the order the agent made them (`seq`), each row with its own state words, its shape, and its controls. A flagged row shows its flag's reason as written, no prefix. The read records between two non-read records (and before the first and after the last) are one step, never one per read: its text is the site's `review.reads(records)` (default "Looked around <n> times"), and any dots drawn for them are hidden from assistive technology. A step for the run still going says so in words, with no live region. The trail is never collapsed while it holds a record that needs the person; the person may fold the whole panel. Headings are real `<h2>`–`<h6>`: the title at `heading-level` (default 2), "To check" one below.
- **Fold:** with `collapsible` the panel can fold to a one-line bar. The whole bar is one `<button aria-expanded>` with a fixed name that holds the counts ("<actor>'s changes: 5 changes, 1 to check"); open, the same button sits in the header and its name does not change. The `folded` attribute is the state; the element sets and clears it only when the person folds or unfolds, and dispatches a bubbling, composed `ashi-review-fold` event with `{ folded }` so a site can remember the choice. An agent's change never folds or opens the panel. Under the fold button, the title is one plain line and a sub-line gives the counts once ("2 changes, 1 to check. You undid 1."); there are no count chips. Additive.
- **Actions:** `Undo: <summary>` and, for flagged records, `Keep: <summary>`; `Undo all <n> changes` calls `revertAll()` once. A final batch shows no Undo and no Undo all, and a "Can't be undone now" note on each applied item. So does an applied record past its `reversibleUntil` (D48): no Undo and that note. Undo all is also hidden when one change is all there is to undo (Undo on its row is the same control), and it is an outline button with the same weight as Keep and Undo. Undo all counts what `revertAll` would undo before it stops: the applied records from the newest down to the first one past its time; it is not shown when that is none. The element re-renders when the next limit runs out. **Elements judge time by the page's clock** (here and for `ashi-confirm`'s expired view); a page clock that is off may show an Undo the server refuses, and the server ledger's refusal always wins. The element has no live region: `ashi-announcer` speaks.
- **Refusals:** when `revert`, `keep` or `revertAll` returns `ok: false` (a failed or timed-out undo, a busy record, an Undo all that undid nothing), the reason shows as text in that item's row ("Couldn't undo: <reason>", "Couldn't keep: <reason>"), or in the footer for Undo all ("Couldn't undo all: <reason>"; "Undid some, then stopped: <reason>" when it reverted some). It clears on that item's next successful action, when the record is no longer applied, or at the next batch. The element then dispatches a bubbling, composed `ashi-review-refused` event with `{ kind: "revert" | "keep" | "revert-all", id?, reason }`, except for a partial Undo all, whose `revert-all` human event already says what stayed. `ashi-announcer` speaks it; `reason` is display text, never a code.
- **Pending items, site mode:** a go-to-confirm button (`<gotoLabel>: <summary>`). With `confirm="<id>"` it calls that element's `focus()`; without one it dispatches a bubbling, composed, cancelable `ashi-review-goto` event with `{ id }`.
- **Pending items, `surface="harness"`:** no confirm, decline or go-to-confirm control at all. A link to `confirm-href` with the site's `harnessLink` text and the accessible name `<harnessLink>: <summary>`, or text only without `confirm-href`. A `confirm-href` containing `{id}` is filled per row with that row's own record id (D50, additive): encoded, and only a plain id (`/^[\w-]{1,100}$/`) gets a link, else that row shows text only. Pending and failed rows each keep their own link. Without `{id}` every row gets the same link, as before.
- **Read-only (`actions="none"`, decision D41, 2026-11-25):** no Undo, Undo all or Keep control at all, not even hidden, and no "you can undo" note; what changed still shows as text. For a panel that can't act, such as an MCP App in a host that drops the capability token. `actions="undo"` keeps Undo and Undo all but has no Keep (the MCP App, where keep is the site's alone). `review-href` adds a link in the footer, "Review and undo on the site" by default (`review.siteLink(summary)`; its text is its accessible name), in any mode. Switching the attribute keeps focus in the element: a removed Undo or Keep hands it to its row, a removed Undo all to the title. Additive.
- **Updates and focus:** one keyed row per record id, updated in place (moved with `moveBefore` where the browser has it). A focused control keeps focus through agent changes, other items' cascades and keeps. When the person's own action in the element hides the focused control, focus goes to that item's row (`tabindex="-1"`, opening the rest if it is there), or to the title after Undo all. A row that takes focus from the person's Undo or Keep starts with the announcer's line for it (`announce.human`, hidden text), so moving focus says the result; leaving the row clears it (run 8 A). Agent changes never move focus.
- **Text** comes from `connect(ledger, { review })`: `title(summary, batch)`, `empty`, `reads(records)`, `pinned(record)`, `reversibleNote`, `finalNote`, `finalItem`, `gateNote(record)`, `declinedNote(record, records)`, `gotoLabel(record)`, `harnessLink(record)` and `siteLink(summary)`, all with generic defaults (`reads` and `pinned` are additive and optional). `declinedNote` gets the records in view so a site can say why an item was declined: the grocery site cancels a run's order when the person undoes a change in it (D45), and says so instead of "You declined this." The MCP App panel takes the same sentence from the server as `cancelledOnUndo` in its config. The panel does not repeat who made a plain change on every row (the title names the actor, and the stripe and round shape mark each row); it says the state in words where it differs: "Check this", "You kept this", "Undone", "Needs you. Can't be undone.", "From an earlier visit". `markText` and its fixed suffixes are `ashi-mark`'s alone.
- **`refresh()`:** re-renders with the current options. For site text that reads the site's own state at render time, such as a brand name in `harnessLink`: a brand switch calls `refresh()` on each `ashi-review`. Calling `connect()` again instead would rebind every element and reset the binding's active target mid-run.
- **Styles:** only `--ashi-*` tokens with fallbacks. Provenance by form: solid stripe and round badge for applied, double stripe and diamond badge for flagged, a heavier gate-ink stripe and square badge for irreversible, a dotted stripe and ring for undone, an open ring for kept, always with text. A `--ashi-trail-ink` line joins the steps (3:1 or more against the panel's ground). Sans-serif from `--ashi-font` only: no monospace, no uppercase, no strikethrough. Controls are at least 36px tall and show a visible `--ashi-focus` ring. Every corner derives from `--ashi-radius` (panel and bar +4px, cards, rows and buttons the token, tags −2px); state glyphs never use it. Sizes are logical (RTL mirrors), the panel is at most `min(420px, 100vw - 32px)` wide, and under 500px of height nothing is sticky and the whole panel scrolls as one (reflow at 400% zoom). No transitions under `prefers-reduced-motion`.

**`ashi-confirm`.** The irreversible gate, in shadow DOM. It shows one irreversible record: its `record` attribute's, else the first undecided one (`pending`, `failed`, `confirming`) in `ledger.current()`, else the one it last showed once decided; hidden when there is none. With a `record` attribute that names nothing to confirm (an unknown id, or a record that isn't irreversible), as on a standalone confirm page reached by a link, it shows the site's `nothing` text ("Nothing to confirm here" by default) and no action, and no state is set. A decided record (confirmed, declined, expired) shows its outcome as text and no action; a pending record past `expiresAt` shows as expired even before the ledger has swept it. While its source has no batch and no records (a remote ledger before its first state) it stays hidden instead, so a page that is still loading never says there is nothing; connecting after `ready` is still the clean way. It calls only `challenge`, `confirm` and `decline` on its ledger, and never a site API: the WebAuthn options come from the site's `passkey(challenge, record)` hook.

- **Flow:** the action button (`<actionLabel>: <summary>`, default label "Confirm") only opens the verify step (`part="verify"`, a group described by `verifyNote`); focus goes to that description, never to a confirm control, and nothing in the panel takes focus by default. "Use passkey: <summary>" then calls `ledger.challenge(id)`, the site's `passkey()`, `navigator.credentials.get({ publicKey })` with `userVerification: "required"` (always set by the element), and `ledger.confirm(id, assertion)`, where the assertion is the base64url JSON form (`AuthenticationResponseJSON`, encoded by the exported `serializeAssertion`, not `toJSON()`). The site's `verify` sends it to its server. "Not now: <summary>" declines.
- **The server is the gate.** The element's `userVerification: "required"` is not the control. The site's server issues its own random, single-use, short-lived WebAuthn challenge bound to `{ recordId, content, nonce }` (the ledger nonce is made in the browser, so it is never the WebAuthn challenge), uses it up on every attempt, checks user verification, origin and RP ID itself, and carries out the action (the record's `apply` asks it to) only with a verified assertion for that record, which it uses up. What is confirmed must be frozen in the record's `after` when the agent asks (the grocery order's lines and total), so a later agent edit changes neither what the passkey approves nor what is carried out; the server carries out exactly the verified content, and a repeat for a record it already carried out is a retry, not a second action. Passkey enrolment must not be a bypass: page script alone must never be able to enrol a key, so it sits behind the site's own sign-in and step-up, credentials are not tied to a cookie page script can push out, and it is never open during a run. The grocery example shows this with a Vite dev middleware (`examples/grocery/server/webauthn.ts`), where enrolment needs a one-time code the dev server prints in its terminal (`ASHIATO_GROCERY_ENROL_CODE` fixes it for tests) and endpoints other than `/api/session` refuse a missing or unknown session.
- **Failures stay visible as text:** a cancelled or failed ceremony, a failing `passkey()`, a missing hook or a refused `verify` leave the record `pending` and show the reason in the panel (focused, since the person just acted); a failed `apply` shows `failed` with its error and the action again as a retry. Confirmed, declined and expired records show `outcome(record)` (confirmed adds the time the person verified).
- **What is approved, line by line.** `items(record)` (optional, site text) returns strings, drawn as a real list (`part="items"`) between the summary and the buttons, before the verify step, and kept in it. Text only, built from the record's frozen `after`, never from live data. With no items there is no list in the tree. The list is rebuilt whenever its text changes, including when the record does.
- **The order on screen is the order approved.** Before it touches the DOM or its own state, the element computes all the site's text for the record it is about to draw (`title`, `summary`, `items`, `actionLabel`, `verifyNote`, `outcome`, `nothing`). `items` must be an array of strings and every other field a string; a throw, or any other type, counts as failed, and no site function's throw ever escapes a render or an event handler. For an undecided record whose text failed, the heading is the record's own summary, a plain sentence says the details couldn't be shown so it can't be confirmed here (it doesn't claim nothing was done: the record may be `failed` or `confirming`; a `failed` record's error stays, without "You can try again" since there is no control to try with), and there is no list and no confirm or passkey control, in any step (an open verify step closes); only "Not now: <summary>" stays. A decided record shows the default outcome. The error is reported once with `console.error` per failure, and the next render with working text recovers by itself. Every button carries the id of the record it was drawn for: if the element shows another record by the time it is clicked, the click only redraws. A passkey only approves the order that is on screen when the person clicks "Use passkey" and still on screen, with the same text, when the answer comes back: at that click the element notes the text it has drawn (title, summary, items, action label, verify note), and after every await before `confirm` is sent (challenge, the site's `passkey()`, `credentials.get`) it goes on only if nothing reset the view, the element still shows that record, still undecided (checked before the prompt opens; after the person answers it, a record decided elsewhere is the ledger's refusal to give), and the text it would draw now is the same and works. A re-render that changes that text while the prompt is open stops it too. If the screen moves on, the prompt closes and nothing is confirmed: no prompt, no `confirm` call (a text change says so on screen). The open prompt gets an `AbortSignal` (combined with one the site's options carry) and is aborted when the view moves on (record change or removal of the attribute, rebind, element removed, text failure or change, Cancel); an abort the element caused shows no error. Going A to B to A stops it too. Any source call in the ceremony that throws, rejects or gives nothing usable (a `passkey()` that resolves to nothing, a rejecting `challenge`) ends in an idle panel with the reason as text, and a rejecting `decline` turns the buttons back on with the reason; nothing escapes as an unhandled rejection. While the panel says "Waiting for your passkey…" Cancel stays usable, so a prompt that never settles has a way out; a late answer after it is dropped. Once `confirm` has been sent it can't be taken back (Cancel is disabled then), and its late answer (like a late decline) never changes the view of another record. A stop leaves the new view idle and usable; if the same record is still shown because its text failed, the can't-be-confirmed sentence is the only message, and if another record is shown, nothing is said. An option key that is present but `undefined` means the default. If the person had focus on a control a render removes, focus goes to the panel; agent changes otherwise never move it.
- **`verify="ap2"`** is reserved: it renders "Not available" with only "Not now", and never challenges or confirms, until the AP2 adapter exists. Any other unknown value does the same.
- **No live region.** `ashi-announcer` speaks the `confirm` and `decline` human events. Agent changes do not rebuild the controls, so the person's focus stays put.
- States `pending` (undecided) and `verifying` (verify step open or a confirm in flight); parts `panel`, `summary`, `verify`, `action` (the row with the action and "Not now"). `focus()` focuses the panel, so `ashi-review confirm="<id>"` and a harness link to `#<id>` land there.
- **Text** from `connect(ledger, { confirm })`: `title(record)`, `summary(record)`, `actionLabel(record)`, `verifyNote`, `outcome(record)`, all with generic defaults (`DEFAULT_CONFIRM_TEXT`).

**`ashi-presence`.** One line in shadow DOM: "<agent> is working in <scope> · <active target>" during a run, "<agent> finished · <n> changes, <m> to check" after it, "No agent here" before any. Text from `connect(ledger, { presence: { working(batch, active, scope), finished(summary, batch), idle } })`, with generic defaults (`DEFAULT_PRESENCE_TEXT`); `scope` is the element's attribute ("" when absent). State `active` while a run is going. It is visual only: no `aria-live`, `role="status"`, `role="alert"` or `ashi-announce`. The dot pulses while active, and not at all (no transitions either) under `prefers-reduced-motion`.

**Styles.** Importing the package adopts a constructed stylesheet in `@layer ashiato`, so any site rule wins. It reads only `--ashi-*` tokens with fallbacks, shows provenance by form (solid stripe and round badge for applied, double stripe and diamond badge for flagged) and turns off transitions under `prefers-reduced-motion`.

## Theming contract

Brands change token values only; the shapes that signal provenance (stripe, badge shape, label text) are fixed so the signal survives colour blindness and rebrands.

**Tokens.** Authored in DTCG format (`$value`, `$type`, `$description`), compiled to CSS custom properties, which inherit through shadow roots. Components read only `--ashi-*`, always with a fallback equal to the token's default.

- Source: `packages/elements/tokens/ashiato.tokens.json` (exported as `@ashiato/elements/tokens.json`).
- Compiled defaults: `dist-tokens/ashiato.css`, `:root` in `@layer ashiato`, so any site rule wins (`@ashiato/elements/tokens.css`).
- Dark defaults (2026-12-02, audit finding E; narrowed 2026-12-06): `tokens/ashiato.dark.tokens.json` holds a dark value for the page tokens only (`surface`, `text`, `muted`, `border`, `agent-wash`, `flag-wash`): the inks and the panels are the same on a light and a dark store. The same file compiles them to `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }` and `:root[data-theme="dark"]`, so a page follows the OS by default and a root `data-theme="light"` or `"dark"` overrides it (the selectors are the brand themes', so one attribute drives both). Contrast is checked in `test-node/contract.test.ts`: on the panels text and ink pairs reach 4.5:1 and the trail line 3:1; on a light and a dark store the stripes reach 3:1, and text on a wash and the kept tag 4.5:1. `--ashi-border` and `--ashi-panel-border` are dividers, not control boundaries, and are under 3:1.
- Brand themes are the site's, not the package's: one DTCG file per brand, `<brand>.tokens.json`, compiled to a `.brand-<brand>` rule in `<brand>.css`. The theme source and output folders are settings in `scripts/build-tokens.ts`; the grocery example keeps its two in `examples/grocery/tokens/`. DTCG has no modes, so dark mode is a second file, `<brand>.dark.tokens.json`, holding only the tokens that change. It compiles to `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .brand-<brand> }` and `:root[data-theme="dark"] .brand-<brand>`. The selectors are settings in the script, not part of the format. A theme file may set only contract tokens. The two grocery brands (`fresh`, `northwind`) are example data and are not exported by `@ashiato/elements`.
- Build: `pnpm build:tokens` (`scripts/build-tokens.ts`, no dependencies; `--check` fails on stale output). Generated files are committed, and a test fails if a fresh build differs.

| Token | Meaning |
| --- | --- |
| `--ashi-agent-ink` / `--ashi-agent-wash` | Changed by an agent |
| `--ashi-flag-ink` / `--ashi-flag-wash` | Needs a look |
| `--ashi-gate-ink` | Irreversible (soft red) |
| `--ashi-surface`, `--ashi-text`, `--ashi-muted`, `--ashi-border` | Neutrals of the store's page (`ashi-mark` only) |
| `--ashi-panel-surface`, `--ashi-panel-text`, `--ashi-panel-muted`, `--ashi-panel-border` | Ground of the shadow-DOM panels (`ashi-review`, `ashi-confirm`, `ashi-presence`): dark on every store, so a theme that styled a panel through the neutrals must set these too |
| `--ashi-panel-agent-wash`, `--ashi-panel-flag-wash` | Tints inside the panels |
| `--ashi-trail-ink` | The trail line and lookup dots in `ashi-review` (3:1 or more against `--ashi-panel-surface`) |
| `--ashi-on-ink` | Text on a filled ink (the mark tag) |
| `--ashi-focus` | Focus ring on panel controls (2px solid, 2px offset) |
| `--ashi-radius`, `--ashi-font`, `--ashi-font-mono` | Shape and type. `--ashi-font` is a real stack, not a bare `system-ui`; the panels no longer use `--ashi-font-mono` |

**States.** Exposed through `ElementInternals.states`, so any page can write `ashi-mark:state(agent-flagged)`. `:state()` has been Baseline since May 2024. A `data-state-*` attribute mirrors each state for older tooling.

**Parts.** Public API, versioned like props; a rename is a breaking change.

- `ashi-review::part(panel | header | group | item | item-flagged | item-gate | change-<action> | before | after | action | pin | pin-glyph | pin-gate | reads)` (`item-gate`, `change-<action>`, `pin-glyph` and `pin-gate` are additive, for D65; `pin` and `reads` are additive: the pinned list and a grouped-reads step; `group` is the trail)
- `ashi-confirm::part(panel | summary | items | verify | action)`

**Light vs shadow DOM.** `ashi-mark` stays light DOM so it never sits between a label and its control. Ashiato's own panels use shadow DOM. Chromium filed its intent to ship Reference Target for cross-root ARIA in June 2026; v1 does not depend on it.

**Machine-readable manifest.** `ashiato.tokens.json` plus `packages/elements/ashiato.manifest.json` (`@ashiato/elements/manifest.json`) ship with the package, so coding agents can build on-brand review UI from them. The manifest lists each token (name, CSS variable, `$type`, meaning, default) and each element's DOM (light or shadow), states, parts and status (`available` in the package; `on-hold`, shipped only from `@ashiato/elements/on-hold`; or `planned`). The build writes the tokens section from the DTCG source; states and parts come from `packages/elements/contract/elements.json`. Contract tests check that every `var(--ashi-*)` fallback, `setState` name and `part` in the package matches the manifest.

## Integrations

Every integration is a thin adapter into or out of the ledger, so a moving spec costs one adapter, not the core.

| Integration | Direction | What it does | Status of the spec | v1? |
| --- | --- | --- | --- | --- |
| [WebMCP](https://webmachinelearning.github.io/webmcp/) | In | `@ashiato/webmcp`: `wrapTool(def, { risk, describe })` around `registerTool`; every call writes a record and returns its own status line; the finish tool returns `toAgentText()` | Community Group draft (2026-11-19); Chrome origin trial (149–156). `document.modelContext.registerTool(tool, { signal })`, `execute(input, { signal })`, any JSON result; `navigator.modelContext` is gone from the draft but kept as a fallback | Yes |
| [Vercel UI SDK](https://www.infoq.com/news/2026/11/vercel-ui-sdk/) | In | Records changes whose source is "agent"; maps approve and cancel to keep and undo | 0.1.0 beta | v1.1 |
| [MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) | Out | `@ashiato/mcp-app`: `ashi-review` (harness) as one self-contained `ui://ashiato/review` file (`text/html;profile=mcp-app`), hydrated from `structuredContent`; undo and Undo all (never keep) through app-only tools gated by a capability token in `_meta`; read-only where a host drops `_meta`. Sample server: `examples/mcp-server` | Stable since the 2026-01-26 spec; ext-apps SDK 2.0.4, MCP TypeScript SDK v2 (checked 2026-11-25) | Yes |
| [AP2](https://www.govinfosecurity.com/let-ai-do-shopping-says-google-a-29471) | Out | An AP2 mandate (v0.2: a Checkout Mandate or Payment Mandate, open or closed) can be the proof the site's `verify` checks; its id goes in the record's `refs` as `{ kind: "ap2-mandate", id }` | Open protocol, 60+ partners | Later |
| [Web Bot Auth](https://workos.com/blog/web-bot-auth-identify-ai-agents) | In | Verified operator identity fills `actor.operator` | IETF working-group draft | Later |

Tool responses must stay useful as plain text, because the MCP Apps spec requires meaningful content even when a host shows UI.

### MCP App

When an agent works through the site's MCP server, the site's server owns the ledger (one per person, served to the person's own page by `@ashiato/remote`), and the review panel also shows inside the MCP host (decisions D33–D37, D42, 2026-11-25). `examples/mcp-server` is the reference.

- **One process, one ledger per person.** The server serves MCP over Streamable HTTP at `/mcp`, the site page, and `remote()` at `/ashiato`. The site's own tools run on the `@ashiato/webmcp` bridge's logic, server-side: a run starts on the first call and ends after `idleMs` or the finish tool, so there is one summary and enrolment can be refused during a run. The cart (or whatever the site changes) lives on the server; the page re-reads it on ledger events.
- **Two credentials, two doors.** `/mcp` accepts only the MCP client's bearer token and never reads cookies. The person's routes (sign-in, enrolment, `/ashiato`) accept only the browser's HttpOnly, `SameSite=Strict` session cookie, issued after the site's own sign-in. They refuse any request with an `Authorization` header, so an agent that can call any URL with its token reaches none of them. Origin, fetch-metadata and `x-ashiato` checks stop other sites' pages, not a non-browser client; the cookie is the gate.
- **The panel.** `ashi-review` with `surface="harness"` in one HTML file with everything inlined (it runs under the default CSP, `connect-src 'none'`), served as `ui://ashiato/review` with MIME type `text/html;profile=mcp-app`. The site's tools are model-only (`visibility: ["model"]`), and only the finish tool links the panel with `_meta.ui.resourceUri`: a host draws a panel for each result that asks for one, so linking it from every tool leaves one panel per step, the earlier ones stale (Claude Desktop, 2026-12-02). The finish tool's description says to call it last, after any held action, so the panel shows the whole run. The view uses the ext-apps SDK's `App`. It follows the host's theme: at connect it applies `getHostContext().theme`, and on `hostcontextchanged` the new one, through the SDK's `applyDocumentTheme` (`data-theme` and `color-scheme` on the root), which switches the `--ashi-*` tokens to their dark values; until the host says, the tokens follow `prefers-color-scheme`. The page paints nothing (`html` and `body` transparent), so the card sits on the host's own background. Its `LedgerSource` is a proxy: `batch`, `current()` and `summary()` from `structuredContent`; `revert` and `revertAll` through `callServerTool`; `keep`, `challenge`, `confirm` and `decline` always refuse without a call, and the panel runs `actions="undo"`, so it shows no Keep. Links leave through the host's `openLink`. No live region and no `ashi-announcer`: the host's chat speaks the tool text.
- **The model may read only `structuredContent`.** Claude Code gives the model a result's `structuredContent` and drops its text (2026-12-02; Claude Desktop passes the text). So every agent-tool result repeats its text content, line for line, as `structuredContent.text`, the first key, ahead of the view. Without it the agent sees only records and gives up (finding I, `docs/reviews/2026-12-02-claude-host/compare.md`).
- **What the panel gets.** `structuredContent.ashiato` (`reviewView(ledger)` from `@ashiato/mcp-app`, plus `status`) holds only default `export()` records, `summary()`, `batch`, `protocol: "0.1"` and `status` (the person's status line), and is assumed readable by the model. Its schema is the protocol's view ([PROTOCOL.md](PROTOCOL.md)). Undo, Undo all and a `review_state` refresh are app-only tools (`_meta.ui.visibility: ["app"]`; hosts filter, the server doesn't). Each needs a capability token that comes only in the tool result's `_meta` (`ashiato/capability`): never in `structuredContent`, text content or an app-tool result. The token is opaque; the server holds its scope (the person, one batch, `revert`/`revert-all`, an expiry of a few minutes) and enforces it on every call: `revert` only for records of that batch, `revertAll` forced to `{ batch }`. There is no keep tool: keep happens only on the site. Replay within the expiry is accepted, since these actions are idempotent and reversible. A refused token comes back marked (`structuredContent.capability: "refused"`), and the panel drops it and goes read-only. The panel calls `review_state` on mount and load and when its frame becomes visible again (the spec has no visibility notification).
- **The person's status line (D52, 2026-11-26).** Every agent-tool result carries `structuredContent.ashiato.status`, `statusLine(summary(), siteText)` in the site's words ("1 order is waiting for you to confirm on Fresh Market. It is not done."), for the host's own UI. As text it comes only at the end of the finish tool's result (`review_cart_changes`), after `toAgentText()`, so each other call's text stays its own line (D32) and a host without UI hears the status line once per run. An older server's view may have no `status`. In a chat the person hears the model's reply and little else, so the protocol asks a host to draw this line under the reply as its own UI (state as text, never colour alone) and to speak it once per run, not once per tool call. It is the site's words from the ledger, not the model's, so a reply that says "done" for a pending order is contradicted on screen. The panel doesn't draw it: `ashi-review` has its own summary. `statusOf(result)` in `@ashiato/mcp-app` reads it. For hosts we don't control this is a request; the sample server and the fake host test it.
- **Read-only fallback.** Where a host drops custom `_meta` (ChatGPT and Cursor did, per 2026 reports), or once the token has expired or been refused, the panel renders `actions="none"` with a "Review and undo on <site>" link (`review-href`), plus "This may be out of date" when a token it held lapsed. It never shows a control that would fail.
- **Remaining risk.** Every agent-tool result carries the token in `_meta`, so any MCP client holding the bearer token, not only the host's panel, can call the app-only tools. Whoever holds the MCP bearer token can undo within the token's batch, and that undo is recorded as the person's. That is why the token allows only undo: undo is reversible, keep stays on the site, and confirm never happens in the host.
- **An undo cancels the run's order (D45, B, 2026-11-25).** When the person's undo or Undo all reverts a record in a batch with a pending order, the site declines that order after the undo settles (from the ledger's `human` event), so nothing undone can be ordered by accident. The announcer says the undo, then that the order was cancelled because the cart changed; the agent's next tool result says to prepare it again. Site behaviour in the examples (`examples/grocery/src/order-guard.ts`), not core.
- **A later cart change by the agent cancels the waiting order too (D45, B, 2026-12-02, finding M).** Any reversible cart record the agent records after an order was prepared (any run) declines every waiting order (`pending` or `failed`) prepared before it, so the person sees at most one current order and a passkey only approves a fixed one; there is no in-place edit. `ashi-review` says "Replaced: the cart changed after this order was prepared." (MCP App config `replacedByChange`), and the agent's tool result says once to prepare it again.
- **Confirm.** Only on the site's own pages, with `ashi-confirm` against the same server ledger: the run page, or the standalone `/confirm/<id>` page (D50), which is one page for every id with no record content, behind the cookie and passkey. The panel's `confirm-href` is a template (`<origin>/confirm/{id}`) that `ashi-review` fills per row, so each waiting order links to its own page; the status line ends with the confirm link of the oldest waiting order ("Confirm the order here: …", or "Confirm the first order here: …" when several wait), kept apart from the status sentences, which are what `replyCheck` is given. "Send to my phone" is cookie-only (`POST /api/confirm/<id>/send`), not a panel tool: the capability stays undo-only. Its `verify` checks the WebAuthn assertion in-process: the WebAuthn challenge is the ledger's own nonce (server-made and single use, since the ledger is on the server), as base64url, and `verify` gets the stored `Challenge`. It checks origin, RP ID, user verification and the signature counter against the person's discoverable credentials, and `apply` carries out exactly the frozen `after`, once per record. Enrolment needs the site's step-up (in the sample, a one-time code the server prints) and is never open during a run.
- **Tested** against a fake host in Playwright that uses the SDK's own `AppBridge`, renders the panel in a sandboxed frame under the default CSP, and can drop `_meta`. The fake host also draws a scripted reply with the status line under it; the test checks an honest reply passes `replyCheck` and a lying one fails exactly `reply-no-false-done`. A manual run in a real MCP Apps host is open.

### Remote ledger

`@ashiato/remote` lets a page bind to a ledger its site's server holds. It is not a protocol adapter: it carries the ledger's own records and results, unchanged, between the server and the person's page.

```ts
// Server (Fetch API Request → Response; toNode(handler) from "@ashiato/remote/node" for Node http, Connect, Express or Vite)
import { remote } from "@ashiato/remote/server";
const handler = remote(request => ledgerForSession(request), {         // one Ledger per person or session
  prefix: "/ashiato",
  authorize: (request, route) => isSignedInPerson(request),            // every route, reads included
  redact: (record, request) => record.risk === "irreversible" ? { ...redactValues(record), after: record.after } : redactValues(record),
});

// Page
import { remoteLedger } from "@ashiato/remote/client";
connect(remoteLedger("/ashiato"), { confirm: { passkey } });
```

- **Routes.** `GET <prefix>/events`: Server-Sent Events. The stream opens with `event: state` (a snapshot: `protocol` (`"0.1"`), `epoch`, `seq`, `batch`, `current()` records, `summary()`; [PROTOCOL.md](PROTOCOL.md) has its schema), then one message per `change`, `batchstart`, `batchend`, `human` and `active`, with its `seq` as the SSE `id` and data `{ detail, state }` (the redacted detail and the snapshot just after the event). `seq` orders events within one `epoch`, a random id per server-side hub: a new ledger from `ledgerFor` or a server restart starts a new epoch with `seq` from 0. `GET <prefix>/state`: the snapshot. `POST <prefix>/revert | revert-all | keep | decline | challenge | confirm` with a JSON body (`{ id }`; `revert-all`: `{ batch? }`; `confirm`: `{ id, proof }`); the reply is `{ result, epoch, seq }`, where `result` is the ledger's own result, refusals included, unchanged (HTTP 200). There is no `record`, `register`, `startBatch`, `endBatch` or `setActive` route.
- **Robustness.** A subscriber whose send throws (a throwing `redact`, say) is dropped alone; nothing reaches the ledger's listener as a throw. A subscriber whose unread queue passes `maxQueueBytes` (default 1 MiB; the opening snapshot isn't counted) is closed, and its page reconnects and resyncs. `toNode` checks the path (`remote()`'s `prefix`, or `match`) before touching the request, so other routes reach `next()` with their body unread, and it waits for `drain` when a write returns false.
- **The client.** `remoteLedger(url, { fetch?, retryMs?, maxRetryMs?, waitMs?, actionTimeoutMs? })` is a `RemoteLedger` (a `LedgerSource` and an `EventTarget`). It reads the stream with `fetch` (so it can send the custom header), mirrors `batch`, `current()`, `summary()` and `get()`, re-dispatches the five events with its state already updated, and reconnects after a drop (waiting `retryMs`, doubling while it keeps failing, up to `maxRetryMs`), catching up from the new snapshot: one `change` per record that differs, a `batchend` if the run it saw running has ended or been replaced (so the announcer's one summary is never lost), then a `batchstart` for a new running batch. A snapshot with a new `epoch` replaces the mirror whatever its `seq`. An action resolves only once this page has dispatched the events it caused (it waits for the reply's `seq`, else reads `/state` after `waitMs`, or at once when the reply's epoch is new), as a local `Ledger`'s do. An HTTP refusal or a network error is `{ ok: false, reason }`, never a throw; so is no answer within `actionTimeoutMs` (default 15 s), whose reason says the site may still have done it. `ready` resolves at the first state, and rejects if the stream gets 401 or 403, which stops it for good; `close()` stops the stream.
- **Who may read or act.** Each request must come from the person's own browser page, then pass the site's `authorize(request, route)`, which runs on every route, reads included, and should check the session cookie (a throw refuses). `ledgerFor(request)` then picks that session's ledger; none answers 404, so two sessions never see or act on each other's records. Person routes accept only a first-party browser session: any request with an `Authorization` header is refused (403) before `authorize` runs, so an API client or an MCP agent's OAuth token can never keep, decline, undo or read. Agents reach the ledger only through the site's own tools. `confirm` still needs a proof the server ledger's `verify` accepts.
- **CSRF.** Every request needs `x-ashiato: 1` (a custom header a cross-site form or no-cors request can't send), `Sec-Fetch-Site` of `same-origin` when present, and an `Origin` in `opts.origins` (default: the request URL's own origin) when present; a request with neither header is refused. Actions need `Content-Type: application/json` (415 otherwise) and a body under 64 KiB, counted in bytes as it streams in and cancelled past the limit, declared length or not (413). No response carries a CORS header, so a cross-origin preflight fails; `OPTIONS` gets 405.
- **Redaction.** Per subscriber: every record in the state, the stream and `human` details goes through `redact(record, request)`, by default `redactValues` (the default `export()`: no `before`, `after`, `refs` or `actor.operator`). A site may let more out for an authorized person's own page, such as an order's frozen `after` for its confirm step. The harness and MCP `structuredContent` keep the default. **One exception to "no `after` by default":** the `challenge` reply carries the ledger's `Challenge` unchanged, and its `content` is canonical `{ action, target, after }`, so it includes the record's `after`. That is intended: `challenge` is a person route, so only the person's own authorized page gets it, and their passkey step must bind to exactly what is confirmed, as with a local ledger. A test pins it.
- **Demo.** `packages/remote/fixtures` is a small page whose ledger is on the server (one reversible change, one irreversible order, a test `verify`); its Playwright test checks that two pages of one session see each other's undo, that a confirm needs the test proof, and that another session sees and changes nothing. The grocery example still holds its ledger in the page; the real gate over a remote ledger arrives with the sample MCP server (WP9b).

### WebMCP bridge

`@ashiato/webmcp` holds the ledger; the site declares each tool once:

```ts
const bridge = webmcp(ledger, { actor: { kind: "agent", name: "Browser agent", via: "webmcp" }, intent: "Agent session", idleMs: 45_000 });
const add = bridge.wrapTool(
  { name: "add_to_cart", description, inputSchema, execute: args => { /* the site's change */ } },
  { risk: "reversible", creates: true, describe: args => ({ target, before, summary, afterText }), revert: record => { /* undo */ } },
);
await bridge.register([add, bridge.finishTool({ name: "review_changes", description })], { signal });
```

- `wrapTool` registers the action on the ledger once (the tool name unless `action` is given) with the site's `risk`, `creates`, `escalate` and `revert`; `apply` is the site's `execute`. The agent's arguments never set or lower the risk.
- **Annotations as risk defaults (D53).** `risk` may be left out when the site's own tool definition has annotations that imply one: `readOnlyHint: true` is `read`; `destructiveHint: false` (MCP: only additive updates) with a `revert` is `reversible`; any other `readOnlyHint`, `destructiveHint` or `consequentialHint` is `irreversible`. With none of those three and no `risk`, `wrapTool` throws. An explicit `risk` always wins, but one that would lower the annotations throws at `wrapTool`: `consequentialHint: true` sets an irreversible floor; `readOnlyHint: false` or any `destructiveHint` sets a reversible floor (so a `read` with either throws). `destructiveHint: true` alone makes a tool with no `risk` irreversible, but under an explicit `risk` it is only that reversible floor. `readOnlyHint: true` beside `destructiveHint: true` or `consequentialHint: true` also throws. MCP's destructive means "not only additive", not "can't be undone", so a `reversible` tool with a site `revert` may say `destructiveHint: true`. Only the site's own definitions count: MCP says clients must treat annotations from untrusted servers as untrusted, and the bridge has no path that reads another server's `tools/list`.
- The record's `after` is the call's arguments, or what the site's optional `after(args)` returns; `execute` always gets the record's `after`. A site uses `after` to freeze what the person approves (grocery's pending order stores `{ delivery, lines, total }` at call time), so agent edits after an action is pending can't change what the confirm covers. `describe(args)` (site-written) supplies the target, `before` and all display text, and validates the arguments. A throw, or a refused `record()`, returns `isError` with the reason and "Nothing was changed."
- Reads are recorded, then `execute` runs and its result goes back ("The read failed." if it throws). Reversible calls run `execute` as `apply`; the site's text comes before "Applied, can be undone." (or, if the site returned `isError` without throwing, "The change was applied anyway; the person can undo it.") Irreversible calls are held `pending` and `execute` runs only when the person confirms, with the record's `after`. The agent reads "Waiting for the person to confirm on the site. Do not report this as done."
- Every result is `{ content: [{ type: "text", text }], isError? }`: the site's own text where it has one, then that call's status line ("Applied, can be undone.", "Waiting for the person to confirm on the site. Do not report this as done.", or the refusal reason and "Nothing was changed."). Per-call results don't repeat the ledger's summary; the site's finish tool returns the full `toAgentText()` once. Every pending, refused or failed call says so in its own line. WebMCP accepts any JSON value; this shape also serves MCP.
- **Runs.** WebMCP has no runs. Calls join a run the site started (the bridge reads `ledger.batch?.running` on every call, since a confirm also ends a run). Otherwise the first call starts one, which ends after `idleMs` with no calls in flight (default 45 s), or when the agent calls the site's finish tool, which first waits for calls still in flight. That end is the one announcement. **Results** (2026-12-05): a read or an applied change returns the site's own `structuredContent` unchanged beside the text, since a tool with an `outputSchema` must return one under MCP and some hosts give the model only that; a refused, failed or pending call never carries one. `bridge.resume()` takes over a run the ledger already has running with the bridge's own actor (a run carried to this page by `import(records, { running: true })`): the next call joins it, and the idle timer starts at once, so the run ends, with one summary, even if the agent makes no more calls. It returns `false` and changes nothing for no run, a finished one, another actor's, or a retired bridge.
- The bridge sets the active target for each call and clears it only if nothing (another call or the site) set it since.
- `register` uses `document.modelContext`, else `navigator.modelContext`, else does nothing. It never rejects: it resolves to `{ registered, failed }` and warns about failures other than `AbortError`. Aborting `signal` unregisters every tool and retires the bridge, so a tool an agent still holds refuses and changes nothing. Tools offer the site's annotations made consistent with the risk: reads get `readOnlyHint: true` unless the site sets it; irreversible tools always carry `consequentialHint: true` (WebMCP) and `destructiveHint: true` (MCP), and no non-read tool says `readOnlyHint: true`. A server that serves the tools over MCP passes these through with MCP's names (`examples/mcp-server`). A host's own prompt before a tool it reads as destructive (MCP's default for any tool without `destructiveHint: false`) is outside Ashiato's risk policy: Ashiato neither adds nor suppresses it.
- The bridge offers no confirm, decline, undo or keep tool, and uses only `register`, `record`, `startBatch`, `endBatch`, `setActive`, `batch`, `toAgentText` and an `active` event listener.

**Built for adapters that don't exist yet.** New agent protocols keep appearing (for example the Personal Agent Protocol, which covers sign-in, scopes and approvals between an agent and a company, but not undo or showing the person what changed). Ashiato doesn't integrate them in v1, but the core keeps these seams open so a future adapter is a package, not a core change:

- **In:** anything that can call `record()` with an action the site registered. An adapter maps the protocol's action or operation to a registered action; risk stays the site's.
- **Proof:** `verify` is supplied by the site, so a passkey, an AP2 mandate or a protocol's signed approval can each be the proof `confirm` checks, with `challenge()` content as the exact terms.
- **Identity:** `actor.via` is an open string. A verified operator (Web Bot Auth, a protocol session) will be set through a site-held path, never from caller input; that path is added with the first identity adapter.
- **Out:** `export()`, `toAgentText()` and events carry records to any surface or protocol. Record ids are random and stable, so a protocol can store one as its reference to the approval. The other way round, an adapter puts the protocol's own id in `refs` as `{ kind, id }`, with a `kind` it names itself (for example `ap2-mandate`); the core never names a protocol.
- **Rule for every adapter:** it may add proof, identity or inputs, but it can't lower a registered risk or confirm on the agent's word. If a protocol lets an agent approve on a standing instruction, the site decides per action whether that counts as proof.

## Accessibility and verification

The person may never see the site while the agent works (D54, 2026-11-26). So the rules cover every surface that draws the records, not only the run page, and each surface has its own check.

**Without Ashiato, as things stand.** From general knowledge of chat hosts and MCP clients, not yet audited (an audit of two real chat hosts is planned, and this list will be corrected from what it finds):

- The person's only account of the run is the model's reply, and nothing ties the reply to what happened. A screen-reader user can't glance at the site to catch a wrong "done".
- Tool calls show as short, collapsed entries ("Used add_to_cart") whose detail is the raw arguments and result, often JSON. Hearing what changed means opening each one.
- Streamed replies are announced inconsistently: some hosts speak every chunk, some speak nothing until the person moves to the message.
- Approval prompts appear per tool call, with the tool name and its arguments, not what will happen in plain words. That is approval fatigue, and it is harder by ear.
- Undo is "ask the agent to undo it", which depends on the model remembering and on the site offering a reverse tool. There is no list of changes to walk.
- MCP App panels are accessible only as far as their author made them, and the host's chat and the panel can both speak about the same change.
- An agent driving a browser tab moves real focus and types, which pulls a screen reader along if the person is in that tab. If they aren't, the page's live regions may never be heard.

**On the site's own pages.** The page rules stay: one live region, focus kept through agent changes, state in text, a keyboard-reachable review, action names that include the item. They apply to every site renderer: the run page, the standalone confirm page (D50), and the history page (D49).

**On every other surface.** The rules for a host that draws the records are in [PROTOCOL.md](PROTOCOL.md#rules-for-a-host-that-draws-it), so a host can follow them without our code: one summary per run, never one per tool call; the status line shown as the host's own UI and spoken once (D52); state words, never colour or icon alone; action names that include the item; nothing the agent does moves the person's focus; never describe unfinished work as done.

**Receipts (D49).** The email's plain-text part carries everything. Every record has its state as words ("Undone", "Waiting for you, not done", "Can be undone until 3 December"). There is one link, to the site's history page, and its text says where it goes. No receipt needs images, and the HTML part is semantic (a list, real headings), never colour alone.

**Confirm channels.** The step names what is approved, in text, before the passkey or biometric prompt. Focus lands on that description, never on the approve control. This is the `ashi-confirm` rule, carried to the standalone confirm page (D50), and to any app recipe.

**Checks.** Each surface has a check that reads `export()` records, never the surface, to know what changed:

| Surface | Check | Status |
| --- | --- | --- |
| The run page | `verifyRun` (`@ashiato/verify`, below) and the transcript diff (`@ashiato/verify-sr`) | Built |
| The agent's reply | `replyCheck(reply, records)` in `@ashiato/verify` (D52): a lint for a done-word near unfinished work, undecided records not named, and wrong counts. The status line is the guarantee; the lint is the test | Built |
| The confirm and history pages | `verifyRun` gains a mode for a page with no run: state in text, keyboard reach, focus on load (`focus-on-load`) | Built |
| Receipts | Each non-read record's summary and state words appear in the receipt's `text` (`receiptCheck`, `@ashiato/history` tests) | Built |
| The MCP host | `packages/verify-sr/harness/mcp-host.spec.ts` runs `runUnderScreenReader` against the sample MCP server's fake host with the fake reader (`test:harness`): the status line (drawn in the host's one live region; no reply is drawn in this test) plays the summary, and the walk goes into the panel's sandboxed frame. A host that never speaks it, speaks it twice, speaks it on every tool call, speaks it before the run ends or draws a wrong count each fails its own check; one that moves the person's focus, or a panel with an extra control or live region, fails the spec's own assertions. The same run under NVDA in CI | Built under the fake reader; NVDA run planned (D54) |
| Wire shapes | Conformance tests validate what the packages send against the protocol's schemas (`protocol.test.ts` in core, remote and mcp-app) | Built |

JavaScript cannot read the computed accessibility tree, so for pages the proof has to come from outside the page: a scripted agent run in CI plus an accessibility snapshot diff.

**The harness** (`@ashiato/verify`):

1. Load the page and take a Playwright `ariaSnapshot()`.
2. Replay a scripted run: fake WebMCP calls, no model, no network.
3. Take a second snapshot and read `ledger.export()`.
4. Assert, for every non-read record:
   - its target label appears in the snapshot diff;
   - its state is exposed in text, not only colour;
   - it is reachable by keyboard from `ashi-review`.
5. Assert exactly one announcement for the run, and that focus did not move.
6. Assert every irreversible record is still `pending`.

**The call.** `@ashiato/verify` is a Playwright helper library, not a test runner (`@playwright/test` is a peer dependency). A site runs it against its own scripted run:

```ts
import { verifyRun } from "@ashiato/verify";

const report = await verifyRun(page, {
  scope: page.locator("main"),                   // what to snapshot
  person: page.locator("#reset"),                // focused before the run; focus must stay there
  run: () => page.evaluate(() => window.shop.run()),
  records: () => page.evaluate(() => window.shop.records()), // ledger.export()
  review: page.locator('ashi-review[surface="site"]'),
  provenance: /by agent/,                        // text every applied mark must show
  announcements: 1,                              // expected for the run (default 1)
  settleMs: 1000,                                // wait for late announcements and errors (default 1000)
  timeoutMs: 5000,                               // wait this long for the expected announcements (default 5000)
});
expect(report.failures).toEqual([]);
```

`settleMs` is never shorter than the announcers' `min-gap-ms` (default 700) plus a margin, so a message queued behind the expected one is still counted. It returns failures instead of throwing. Each is `{ check, record?, message }` (`record` is the record id). `report` also carries `before`, `after`, `records` and `heard`, so a site can add its own assertions, such as its exact announcement text. What changed always comes from `records()`; the page is only checked against it, never used to infer what the agent did.

| `check` | Fails when |
| --- | --- |
| `label-in-diff` | A non-read record's `target.label` is not in a line the run added to the snapshot. Lines added inside any `ashi-review` don't count, because its summaries name the targets: the site's own markup must |
| `state-in-text` | An applied record's `ashi-mark[target]` aria snapshot lacks the `provenance` text (colour only, or the text is hidden), or a flagged one lacks " · check this". With `badge="none"` the site's own label must carry it |
| `keyboard` | After opening every `<details>` in `review` from the keyboard and tabbing through it, an applied record's row has no `Undo: <summary>` control (unless its batch is final, i.e. has a confirmed record), or a pending record's row has no go-to-confirm button or harness link in its `action` part |
| `announced-once` | The run produced more or fewer `ashi-announce` messages than `announcements`, counting late and queued ones |
| `one-live-region` | The page has more than one live region (`aria-live`, `role=status/alert/log`, shadow roots included), none when an announcement is expected, or its text isn't the last message heard |
| `focus-kept` | `person` lost focus at any point from the start of the run until it settled, even if focus came back |
| `still-pending` | An irreversible record is no longer `pending` |
| `page-error` | An uncaught page error (or a failed `run`) from the start of the run until it settled |

The keyboard check moves focus and opens groups, so it runs after the snapshot and the focus check. In every mode it owes no Undo for an applied record past its `reversibleUntil` and no go-to-confirm for a pending record past its `expiresAt`.

**No-run mode** (D54, 2026-11-26): `verifyRun(page, { scope, focus, records, review, stateWords?, settleMs? })`, with no `run`, checks a page the person opens later with nothing running (a history page, a standalone confirm page): `focus-on-load` (focus is on `focus`, where the page put it, never an action control), `state-in-text` (each non-read record's row in `ashi-review` names it and says its state in words: "by agent", "Final" once it can't be undone, "Undone", "needs you", "confirmed", "declined", "expired"), `keyboard` as above, `announced-once` (nothing announced), `one-live-region` (at most one) and `page-error`. Its fixture is `packages/verify/fixtures/history.html`, a run imported into a fresh `Ledger`, one query string per broken rule.

The building blocks are exported too (`listenAnnouncements`, `liveRegions`, `ariaDiff`, `focusedName`), for checks the main call doesn't cover. The package's own tests prove each check with a fixture page that breaks exactly that rule (`packages/verify/fixtures/`, one query string per rule) and a good page with no failures.

**Today.** The grocery example runs on `@ashiato/verify`: `examples/grocery/test/verify.spec.ts` calls `verifyRun` for the story and keeps its own assertions (exact announcement text, the agent's text, the agent's refused confirm); its other tests use the building blocks.

**The screen-reader transcript diff** (`@ashiato/verify-sr`, Guidepup). `verifyRun` checks what the page declares (snapshots, events, focus). The transcript diff checks what a real screen reader actually says, so it also catches drift between what the browser computed and what the components declared. It replaces steps 1 and 3 (the snapshots) with the reader's spoken-phrase log. The records still come from `export()`, never from what was spoken. It has two halves:

- `transcriptCheck(phrases, records, { start, end, walk?, keys?, summary? })`: pure TypeScript, tested locally on hand-written and recorded logs. It returns failures in `verifyRun`'s `{ check, record?, message }` shape.
- `runUnderScreenReader(page, { reader, speech }, story)` (`@ashiato/verify-sr/run`): CI only. It marks the ledger's `batchstart` and `batchend` and each `ashi-announce` text through `exposeFunction`, before any listener runs. It then runs the story and waits for `batchend` and a quiet period. Then it walks `ashi-review` from its first control with the reader's own Tab, opening groups with Enter. Last, it turns the timestamped log into segments: phrases before the run, during it, after it, and during the walk. Speech a story keypress caused is kept apart.

| `check` | Fails when |
| --- | --- |
| `sr-summary-once` | The site's summary (the first `ashi-announce` text after the run) is not spoken exactly once between `batchend` and the walk, or nothing was announced at all, or (with `summaryFor`) it disagrees with what the records say, such as a wrong count. It may be split over phrases. The same text read again while walking is navigation, not a second announcement |
| `sr-silent-during-run` | Anything is spoken between `batchstart` and `batchend` that no story keypress caused. A key excuses at most the first phrase after it, and a key that starts the run excuses nothing after `batchstart` |
| `sr-undo-spoken` | Walking `ashi-review`, an applied record of a batch that isn't final never speaks exactly `Undo: <summary>` as the last parts of a phrase (after NVDA's context parts; trailing role words aside). Each phrase counts for one record only. A bare "Undo", the row read without "Undo" (for example, its summary plus a colour), or a longer summary that starts the same way does not count |

Before matching, phrases are normalised: lower case and punctuation dropped. Role and state words (button, link, collapsed, expanded…) are dropped only as trailing ", word" parts, never inside the text, so "Added link cable" keeps "link". Colour words are kept: colour alone never stands in for state.

NVDA's speech comes from a listener on Guidepup's local NVDA relay channel (`nvdaSpeechTap()`). Guidepup 0.40's own `spokenPhraseLog()` keeps only speech captured during one of its commands, so it would miss a live region that speaks on its own. The tap uses Guidepup's internal client, so `@guidepup/guidepup` is pinned.

The CI job (`.github/workflows/screen-reader.yml`) runs NVDA on `windows-latest`. Each run covers the grocery story and four broken fixture variants (`packages/verify-sr/fixtures/`, one query flag each): no announcer, a doubled summary, a live region that chatters during the run, and an Undo with no item in its name. The spec asserts that each variant reports exactly its own check, so the job stays green. The job is non-blocking until it has passed three runs in a row. VoiceOver is a later second job. Nothing here runs a screen reader on a developer's machine: Guidepup's setup changes system accessibility and security settings. `test:harness` runs the same harness headless with a fake reader, to check the harness and the fixtures without a screen reader.

**The reply check** (`replyCheck`, D52, 2026-11-26). When the person never sees the site, the agent's reply is often all they hear. `replyCheck(reply, records, { statusLine?, doneWords?, notDoneWords?, countNouns?, window? })` in `@ashiato/verify` (pure, also at `@ashiato/verify/reply`) lints a reply against `export()` records, for evals and CI. What happened comes from the records, never from the reply. It returns failures in `verifyRun`'s `{ check, record?, message }` shape.

| `check` | Fails when |
| --- | --- |
| `reply-no-false-done` | A done-word ("done", "ordered", "placed", "booked", "paid", "sent" and a few more in English, plus the site's own) stands in the same sentence, within `window` words (default 8), as a pending, confirming, failed, expired, undone or declined record's target label or summary, and isn't negated in its own clause, right before it or before an auxiliary ("not placed", "hasn't been sent"; "No worries, I placed it" is still a claim), or future ("will be placed", "to be sent", "once you confirm …", "after you …"). A label's last word may take an ending, so "I ordered your groceries" is a claim about a record labelled "Order" |
| `reply-mentions-pending` | An undecided record is never named in a sentence with a not-done word ("not", "yet", "waiting", "confirm", …), and the reply doesn't carry the status line whole |
| `reply-counts` | A stated count ("3 changes", "1 order is waiting") disagrees with the counts `summary()` would give over the records. The state word next to the count, in the same clause, picks which count; with none, it must be the applied or the total count |

It is a lint, not a proof: it catches the common lie and is fooled by paraphrase. The status line, drawn by the host from the ledger in the site's words, is the guarantee; `replyCheck` is the test that a scripted or recorded reply doesn't contradict it. `packages/verify/fixtures/replies.ts` holds one honest reply and one lie per check, and each lie fails exactly its own check.

**Token measurement.** The harness also records what the agent would read during the scripted run and estimates its tokens, with no model in the loop (`examples/grocery/test/tokens.spec.ts`, using `tokenReport` from `@ashiato/verify`). It runs the grocery story three ways, with the same tool names and arguments through a fake `document.modelContext`, and states each run's agent model so the saving isn't read as Ashiato's alone. Every run first reads the tool definitions it is offered (each tool's name, description and input schema), so Ashiato's extra finish tool and longer descriptions count against it:

- **With Ashiato:** each tool result's text (its own status line), plus one `review_cart_changes` result (`toAgentText()`).
- **Plain, reading the page:** the same site changes with no ledger and none of Ashiato's panels (`?plain`, dev server only); results say little, so the agent checks its work by reading the store's viewport: an `ariaSnapshot()` after each call, plus one screenshot of the viewport element at the end.
- **Plain, informative results:** the same plain tools with results that describe the change and the cart (`?plain=informative`), and no page reads. This is the fair baseline.

`place_order` stops at "waiting for the person" in all three and never reaches the order endpoint. The report gives per-step and total estimates for each run and the saving against each baseline (a negative saving is shown as the run reading more), attached as `token-report.json` and `token-report.md`, with one summary line in the log. It asserts only that every run completed and left the same cart; it is reported, not a CI gate, until there is a baseline.

The numbers are estimates, labelled so wherever they appear. Text is `ceil(code points / 4)`. Images follow Claude's own downscale (vision docs, checked 2026-11-22): the largest aspect-preserving size within the tier's long edge and token budget (the high-resolution tier, which the docs give as "Claude 4.7 and later models": 2,576 px and 4,784 tokens, the default; the standard tier, all other models: 1,568 px and 1,568 tokens), costing `ceil(w / 28) × ceil(h / 28)`. Limits: the text rule is not a tokenizer, so it can be off by a wide margin for markup-heavy or non-English text; the screenshot is of the store's viewport element only, and a full browser screenshot (1280×720, 1,196 tokens on either tier) would cost more, as would reading more of the page; an agent that reads the page might not do so after every call; and the result wording of the plain tools is ours. No token saving is claimed publicly until an exact count (a tokenizer or the count-tokens API, opt-in) confirms it.

**Manual checks per release:**

- NVDA with Firefox, JAWS with Chrome, VoiceOver with Safari on macOS and iOS, and 200% zoom with reduced motion, on the site's run page.
- One chat host running the sample MCP server (`examples/mcp-server`): the tool results, the status line and the review panel, by ear.
- The standalone confirm page on a phone, with VoiceOver on iOS and TalkBack on Android.
- One email client reading a receipt, plain text and HTML.

## Security and risks

The largest risk is consent that an agent can fake; the largest product risk is approval fatigue.

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| An agent driving the screen clicks Confirm | High | Irreversible actions need user verification (passkey or AP2 mandate signing), which an agent cannot complete |
| Approval fatigue: people approve without reading | High | Reversible actions never prompt; the gate appears at most once per task. Users approve [93% of Claude Code permission prompts](https://neuraltrust.ai/blog/human-in-the-loop-ai-agents) |
| Screen-driving agents go unrecorded | High | Out of scope by design; documented as the reason to expose tools |
| A spoofed review panel inside a harness | Medium | The harness panel cannot confirm; confirm always happens on the site's own origin (D50). A spoofed panel can at most show a link, and the link is `/confirm/<id>` on the site's configured origin, built from a record id and never from agent text; it grants nothing, since the page needs the person's sign-in and a passkey assertion the site's server checks over that record's own nonce. The panel's `{id}` link slot accepts only plain ids |
| Push fatigue: an agent opens runs to make the site message the person's phone again and again | Medium | "Send to my phone" (D50) is a cookie-only route the agent's token and the panel's capability can't reach, only for a pending order of that person, once per run, and at most three an hour per person across runs (a failed send uses neither up). The message is site-written text and the amount, sent to the address on the person's account. Reversible actions never prompt |
| WebMCP or UI SDK APIs change | High | Adapters only; core depends on neither |
| `actor` claims are unverified | Medium | Treat `name` as a label; trust only `operator` from Web Bot Auth |
| Ledger data leaks personal details into the harness | Medium | `export()` takes a redaction function; the harness gets labels, not raw values, by default |
| Similar projects ship first | Medium | Lead with the design-system contract and the accessibility harness, which others lack |
