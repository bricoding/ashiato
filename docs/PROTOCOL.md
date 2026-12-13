# Ashiato protocol 0.1

> **Internal and unstable.** This is not a published protocol (SPEC.md D63). It documents the shapes the Ashiato packages send to each other, and it may change without notice. It stays internal until a second implementer reads it.

Nov 26, 2026 · B · **Unstable** until a second implementer has read it.

The Ashiato protocol is how a site's ledger of agent actions reaches the surfaces that draw it: agent hosts (chat apps, MCP clients), browsers, OS assistants, and the site's own pages. A platform can read the records and draw them with its own UI, without Ashiato's elements or code. The `@ashiato/*` packages are the reference implementation. This page holds the shapes and rules. `docs/SPEC.md` holds the reasons, and `docs/API.md` the TypeScript API of `@ashiato/core`.

The JSON Schemas (draft 2020-12) are in `protocol/`:

| Schema | `$id` | What it covers |
| --- | --- | --- |
| `record.schema.json` | `urn:ashiato:protocol:0.1:record` | A change record (full or redacted); `$defs/redacted`, the shape a host gets; `$defs/challenge` |
| `snapshot.schema.json` | `urn:ashiato:protocol:0.1:snapshot` | The snapshot a site streams to the person's page; `$defs/view`, the view in an MCP tool result; `$defs/summary`, `$defs/batch` |
| `event.schema.json` | `urn:ashiato:protocol:0.1:event` | One ledger event: its type, detail and (over SSE) the snapshot after it |

The schemas are strict, so they can test senders: they refuse unknown fields. A reader must ignore fields it doesn't know. "Must", "must not", "should" and "may" carry their RFC 2119 meanings. Fields marked **Planned (Dnn)** are optional in the schemas but not yet sent by the reference implementation; Dnn names the decision in `docs/SPEC.md` that adds them. A reader must accept a message without them.

## Records

Every agent action becomes one record on the site, before anything changes on the screen. One ledger per person (or session) holds them, and every surface draws the same records.

| Field | Meaning |
| --- | --- |
| `id` | Random, stable, unique. The site uses it as the idempotency key for the real action |
| `batch` | The run the record belongs to. A run is one agent task, from its first call to its end |
| `seq` | Order within one ledger, from 1 |
| `actor` | `{ kind: "agent" \| "person", name, via, operator? }`. `name` is a label, not an identity. `operator` is set only by an identity adapter (such as Web Bot Auth) and never by the caller |
| `intent` | The person's words for the run: "Reorder my usual groceries" |
| `action`, `target` | The site's registered action name, and `{ id, label }` of what it changed |
| `risk` | `read`, `reversible` or `irreversible` (below) |
| `summary` | Site-written text naming the change: "Swapped oat milk for almond milk". Hosts use it in labels and action names |
| `beforeText`, `afterText` | Optional site-written display text: "2 × Oat milk" |
| `before`, `after` | Raw values. `after` of an irreversible record is exactly what the person confirms |
| `flag` | `{ reason }`: a judgment call the agent admits to. Shown first |
| `status`, `reviewed` | Where the record is in the state machine; whether the person kept a flagged change |
| `at`, `expiresAt` | When it was recorded; when a pending record stops being confirmable (milliseconds since the Unix epoch) |
| `reversibleUntil` | Added in 0.1 (D48). After this time an applied record can no longer be undone. It stays `applied` and is shown as final |
| `confirmedAfterSeq` | Added in 0.1 (2026-12-13). Only on a `confirmed` record: the highest `seq` in the ledger when it was confirmed. The confirm reached the site after every record up to this `seq` and before every later one, which decides which undo on its target comes first |
| `revertedBy`, `declinedBy` | `person` or `cascade`; present exactly when the status is `reverted` or `declined` |
| `error` | Why a confirmed action failed |
| `refs` | `[{ kind, id }]`: the action's ids in other systems, set by adapters, such as `{ kind: "ap2-mandate", id }`. A reader never infers meaning from a `kind` it doesn't know |

**The redacted shape** (`record.schema.json#/$defs/redacted`) is what a host gets by default: ids, labels and display text, with no `before`, `after`, `refs` or `actor.operator`. Display text is site-written, so the agent never writes what the person reads. A site may let more out to the person's own signed-in page (an order's frozen `after` for its confirm step, say), never to a host. A host must assume the model can read anything it is sent.

## Risk and policy

The site sets each action's risk once, when it registers the action. A call may raise it, never lower it. An agent, a host or a tool's annotations from another server never set it.

| Risk | What happens | Status after recording |
| --- | --- | --- |
| `read` | Logged only | `done` |
| `reversible` | Applied now, `before` kept, the person can undo it | `applied` |
| `irreversible` | Held until the person confirms with a step only they can complete | `pending` |

No `before` means not reversible: such a record is held as `irreversible`. So the schema ties risk to status: a `read` record is always `done`; a `reversible` one is `applied`, `reverting` or `reverted`; an `irreversible` one is `pending`, `confirming`, `confirmed`, `declined`, `failed` or `expired`. Reversible actions never prompt the person.

## Statuses

Any change not in this table is a bug in the sender. `new` means "not in the ledger yet".

| From | To | When |
| --- | --- | --- |
| `new` | `done` | A read is recorded |
| `new` | `applied` | A reversible change is recorded and applied |
| `new` | `pending` | An irreversible change is recorded (or one with no `before`) |
| `applied` | `applied` | The person keeps a flagged change, flagged only (`reviewed` becomes true) |
| `applied` | `reverting` | The person undoes it, or undoes the whole run |
| `reverting` | `reverted` | The undo succeeded |
| `reverting` | `applied` | The undo failed or timed out |
| `applied` | `reverted` | Cascade: an earlier change that created the same target was undone |
| `pending`, `failed` | `confirming` | The person's verification step started |
| `confirming` | `pending`, `failed` | The proof was not accepted, or timed out (back to where it came from), or the action failed |
| `confirming` | `expired` | Verified, but too late |
| `confirming` | `confirmed` | Verified in time, and the action succeeded |
| `pending`, `failed` | `declined` | The person declined it, or a cascade did |
| `pending`, `failed` | `expired` | `expiresAt` passed |

`reverting` and `confirming` are in progress. `done`, `reverted`, `declined`, `confirmed` and `expired` are terminal. Undecided records (`pending`, `confirming`, `failed`) stay in view across runs until the person decides. A run with a `confirmed` record is final: nothing in it can be undone after that.

## Events and views

A ledger sends five events. Their details are in `event.schema.json`.

| Event | Detail |
| --- | --- |
| `change` | The record, after it changed |
| `batchstart`, `batchend` | The run: `{ id, intent, actor, running }` |
| `human` | What the person did: `{ kind: "revert" \| "keep" \| "confirm" \| "decline", record }`, or one `{ kind: "revert-all", batch, records, failed? }` for an Undo all, however many records it reverted |
| `active` | The target the agent is working on now, as `{ id, label }` only, or `null` |

**The snapshot** (`snapshot.schema.json`) is the ledger's view at one point: `protocol` (`"0.1"`), `status` (optional; the status line below; the reference `remote()` doesn't send it yet), `epoch`, `seq`, `batch` (the latest run, or `null`), `records` (the records in view: the latest run plus undecided records from earlier ones) and `summary` (counts over them, and `final`). `seq` orders events and snapshots within one `epoch`; a new `epoch` (a new ledger, a server restart) restarts `seq` at 0, and a reader replaces what it holds.

**The view** (`snapshot.schema.json#/$defs/view`) is what a host gets with a tool result: `protocol` (`"0.1"`), `status` (the status line below), `batch`, `records` (redacted shape only) and `summary`. It never holds a capability, a challenge or a proof.

**The status line** (added in 0.1, D52). A short sentence the site writes from the ledger's summary, never from the model: "1 order is waiting for you. It is not done." It is `status` in the view on every MCP tool result, and the last text line of the run's finish tool result only, so a host without UI hears it once per run. The snapshot may carry it too; the reference `remote()` doesn't send it yet. Sites word it with `statusLine(summary, text)` from `@ashiato/mcp-app`.

## The gate

Only the person confirms. This is the protocol's one hard rule, and no binding or host may weaken it.

- An irreversible record is confirmed only through the site: the site issues a single-use challenge for that record (`record.schema.json#/$defs/challenge`), the person completes a step out of the agent's reach, and the site's server checks the proof.
- The challenge's `content` is the canonical JSON of `{ action, target, after }`: object keys sorted by code unit, members whose value is undefined dropped, array order kept, no whitespace, values as `JSON.stringify` writes them. The proof must cover the record id, that content and the challenge's nonce, so it can't be replayed onto another record or a changed cart.
- A trusted step must be out of the agent's reach (the agent, its host and the page it drives can't perform or fake it), must show what is approved as text before the person approves, must bind to that content, and must be checked by the site's server. Today that step is the site's own confirm page on the person's signed-in session, with a passkey and user verification; the site's server ledger checks the assertion (`examples/mcp-server` builds one).
- A host must never hold a challenge or a proof, and must never draw a confirm control. Today the review panel links the person to that page on the site (`ashi-review`'s `confirm-href`); the link itself grants nothing, and the page sits behind the site's sign-in.
- **Standalone confirm page (D50).** A site serves `/confirm/` plus the record id on its own origin: the same page for every id, with no record content, `no-store` and `no-referrer`. The page signs the person in, then shows the record on their own ledger (the site writes this page itself; Ashiato ships no confirm element, D67), so an unknown or someone else's id, and a decided or expired order that is no longer in the ledger's current view, get a text-only "nothing to confirm" state, and a decided or expired order still in view shows its outcome as text. No state has an action. The link grants nothing. A host reaches it by a link (the panel's `confirm-href` template has an `{id}` that `ashi-review` fills per waiting order, and the status line ends with the oldest waiting order's link) or a message the site sends ("Send to my phone": site-written text, once per run, capped per person; the reference site does this on its cookie page only). A QR code or a push in the site's own app are not built.
- A tool result for an irreversible call tells the model the action is waiting for the person and is not done.

## Transport bindings (informative)

These are how the reference implementation carries the shapes. Other bindings may follow.

- **MCP tool results.** `structuredContent.ashiato` is the view. Text content states each call's own outcome in words (the finish tool's text ends with the status line). An agent tool repeats that text, line for line, as `structuredContent.text`, the first key: some hosts give the model `structuredContent` instead of the text (Claude Code, 2026-12-02), and without it the model never sees the call's answer. A capability for the review panel's app-only tools (undo, Undo all, refresh; never keep, confirm or decline) goes only in `_meta["ashiato/capability"]`, never in `structuredContent` or text. The review panel is `ui://ashiato/review` (`text/html;profile=mcp-app`). Where a host drops `_meta`, the panel is read-only and links to the site. (MCP Apps 2026-01-26, checked 2026-11-25; see `packages/mcp-app/README.md`.)
- **WebMCP tool results.** `{ content: [{ type: "text", text }], isError? }`: the site's own text, then that call's outcome line. The site's finish tool returns the whole run's text once.
- **Server-Sent Events** (`@ashiato/remote`, the person's own signed-in page only). `GET <prefix>/events` opens with `event: state` (data: a snapshot), then one message per ledger event: `event: <type>`, `id: <seq>`, data `{ detail, state }`. `GET <prefix>/state` returns a snapshot. Person actions are `POST <prefix>/revert | revert-all | keep | decline | challenge | confirm`, answered `{ result, epoch, seq }`. No route records, registers or starts a run, and none accepts an agent's credential.

## Rules for a host that draws it

A host that shows Ashiato records (a chat app, an MCP client, an OS assistant, a browser) must follow these. They are the accessibility rules of the site's own pages, carried to every other surface.

1. **State as words.** Every record's state is shown as text ("Undone", "Waiting for you, not done", "Can be undone until 3 December"), never by colour, icon or position alone.
2. **One summary per run.** Speak or post one summary when a run ends, never one per tool call. Nothing is announced while the run is in progress.
3. **Show the status line** (when `status` is present). Draw `status` as the host's own UI under the model's reply, not inside it, and speak it once per run. It comes from the ledger, not the model, so it corrects a reply that says "done" too early.
4. **Never call unfinished work done.** Pending, confirming, failed, expired, declined and undone records are never described as done, ordered, placed, paid or sent, in the host's own words or its summaries.
5. **Name the item.** Every action control's name includes the record's summary: "Undo: Swapped oat milk for almond milk", never a bare "Undo".
6. **Keep focus.** Nothing the agent does moves the person's focus or scrolls them away.
7. **Never confirm.** Link to the site's own confirm step instead (the gate, above). Approval of a reversible change is never asked for.
8. **Keyboard and screen reader.** Every record and its actions can be reached and used by keyboard, and are exposed with their names and states to assistive technology.

## Versioning

`protocol` in the snapshot and the view names the version the sender speaks: `"0.1"`. An additive change (a new optional field, a new event detail field, a new binding) bumps the minor version. Removing or renaming a field, or changing what a field means, needs a new major version. Until 1.0, minor versions may change rules too, and every change is listed here. The reference implementation's conformance tests (`packages/core/test/protocol.test.ts`, `packages/remote/test/protocol.test.ts`, `packages/mcp-app/test/protocol.test.ts`) validate what it sends against these schemas.
