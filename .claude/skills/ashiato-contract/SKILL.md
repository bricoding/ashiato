---
name: ashiato-contract
description: Rules for building or changing anything in Ashiato (ledger, change records, ashi-* web components, tokens, states, parts, WebMCP/MCP Apps adapters, verification tests). Use before writing or reviewing Ashiato code, styles or tests, and when building review UI for agent actions on top of Ashiato.
---

# Ashiato contract

Ashiato lets a site show what an AI agent changed, review and undo it, and keep irreversible actions behind a step only the person can complete. These rules are the contract. Code that breaks one is a bug, even if tests pass. Full rationale: `docs/SPEC.md`.

If a task seems to need breaking a rule, stop and ask the maintainer. Do not work around it.

**Version 2 (accepted 2026-12-03, D56–D64 in `docs/SPEC.md`):** new work goes to undo and provenance on the site page. `remote` and `mcp-app` are frozen: keep them working, don't extend them. The on-hold features (`ashi-confirm`, `ashi-presence`, `history`, `verify-sr`, the token report) were deleted on 2026-12-11 (D65); the tag `archive/on-hold-2026-12-11` keeps them. The core rules below are unchanged.

## 1. Ledger invariants

The ledger (`packages/core`) is the single source of truth. It has no DOM dependency.

- Every agent action becomes a `ChangeRecord` **before** anything touches the UI. Components never infer state from the DOM.
- `risk` is one of `read | reversible | irreversible`.
  - `read` → status `done`, logged only.
  - `reversible` → applied immediately, status `applied`, undoable.
  - `irreversible` → status `pending`, never applied by `record()`.
- Risk is set by the site at `register(action, { risk, ... })`, once per action. A call may raise it (`RecordInput.risk`), never lower it. There is no `escalate`. Unregistered actions are refused, reads included.
- A record with no `before` is **not reversible**. Policy upgrades it to `irreversible`. Never invent a `before`.
- `confirm(id, proof)` moves a record to `confirmed` **only** when there is a challenge from `challenge(id)` and the site's `verify` accepts the proof. No verifier means nothing confirms. Agents, tools, the harness panel and tests that mimic an agent must never hold a valid proof. The real gate is the site's server checking the WebAuthn assertion or AP2 signature.
- Locks, timeouts, in-flight statuses, cascades and what confirming does to a batch: see "Locks and timeouts" and "Cascades and batches" in `packages/core/skillex/private/core-invariants.md`. Also: `record()` throws once its batch is final, and while the person is confirming in the run, including from a confirm's own `apply`.
- The state machine is in `docs/SPEC.md` and `packages/core/test/model.ts`; any status change not in it is a bug.
- `revert`, `keep`, `confirm` and `decline` return a `Result`; a refusal has a reason and fires no event.
- `revertAll({ batch? })` (the person's "Undo all") reverts the applied records of one batch (default: the latest), newest first, under one lock covering what each single undo would. Cascades apply as for `revert`; a record already reverted by a cascade is skipped. It stops at the first failed or timed-out undo (that record stays `applied`), and `stepTimeoutMs` applies per handler step. Refused while that batch is running, when it is final, or with nothing to undo. Returns `Result & { reverted }`. If it reverted anything it fires exactly one `human` event, kind `revert-all`, detail `{ kind, batch, records, failed? }`, after all state has settled.
- Records are built from an allow-list. Records handed out (to callers, handlers, listeners) are copies. Nothing changes ledger state except its methods. Ids are random; a duplicate throws.
- `refs` keeps only `kind` and `id`, both non-empty strings; anything else makes `record()` throw and store nothing.
- `toAgentText()` must never describe pending, failed, expired or undone work as done.
- `statusLine(summary, text?)` (D52; exported by `@ashiato/mcp-app`, not core, since D69) is the person's status line, from the same `summary()` as `toAgentText()`: counts only, what isn't done first and said to be not done, English by default, `text` (`StatusText`) the site's words per part. The same rule binds site wording. Hosts draw it under the agent's reply; it is the guarantee, `replyCheck` only the test.
- `export()` redacts with an allow-list by default (no `before`, `after`, `refs` or `actor.operator`; `reversibleUntil` is kept). Adapters use `export()`, never raw event details.
- `import(records)` (D48) carries a run to the next page: it loads full stored records into a fresh ledger: once, only with no records and no running batch, after `register` (handlers come from code, never storage). It fires no events and throws, storing nothing, on an unregistered action, a duplicate id or seq, or a record the policy couldn't have made (risk below the registered one, reversible with no `before`, a status its risk can't have). `reverting` comes back `applied`, `confirming` comes back `failed` ("interrupted"), never `confirmed`. The latest record's batch becomes `batch`, not running, unless `import(records, { running: true })` carries a run to the next page (never a final one): then new records join it; final batches stay final; `seq` continues; the sweep expires stale pending records on the first read; the handler's `undoForMs` applies to imported records too (the earlier of the stored `reversibleUntil` and `at + undoForMs`).
- Undo in order (2026-12-12): an undo never runs while a change on its target that landed after it still stands (a later applied record, or a confirm that landed later), except the later applied records a `creates` undo cascades over. `revert` refuses with a reason and no event; `revertAll` stops there. An undo and any other write to its target never overlap: `record()` throws, a confirm or second undo is refused as busy. A confirm stores `confirmedAfterSeq` (the highest `seq` then), so `import()` keeps the landing order; a stored confirm without it counts as landing last. Changes the ledger doesn't hold are caught by `Handler.current` (2026-12-17): the live value in the shape of `record.after`; a difference refuses the undo.
- Undo limits (D48): `reversibleUntil` (the call's, or `at + Handler.undoForMs`; with both, the earlier) `Handler.current(record)` (sync or async; the ledger compares it with `record.after` by `canonical()` and refuses on a difference, a throw or a timeout; runs first) and `Handler.canRevert(record)` (sync or async; only `true` lets it run, a string is the reason). Both run under the undo's lock, within `stepTimeoutMs`. Past the limit or refused, `revert` returns `ok: false`, fires no event, and the record stays `applied`; `revertAll` stops there as at a failed undo. Neither applies to cascaded records. Without a `current` or `canRevert`, an undo still starts synchronously.
- Every irreversible action should carry an `expiresAt` (the examples: 24 hours); `import()` never invents one.
- The public API of `@ashiato/core` is frozen (2026-11-21). `docs/API.md` lists it and says what is breaking. `test/api.test.ts` holds hand-written lists (exports, `Ledger` members with arity, and the internal `LEDGER_EVENTS`, `STATUSES`, `HUMAN_KINDS`, `RISKS`) and type equality checks; edit them by hand only for a planned change. A breaking change needs the maintainer's agreement and a major version, with SPEC, this skill, API.md and the snapshot updated together. Refusal reasons are display text, not API: branch on `ok`, never on `reason`. New event types go in `LEDGER_EVENTS` (internal, `src/constants.ts`). The core exports only `Ledger`, `redactValues`, `VERSION` and types (D69).
- Every invariant above has a unit test. Add the test first (red), then the code.

## 2. Components

| Element | DOM | Owns |
| --- | --- | --- |
| `ashi-mark` | **Light** | In-place marking of site markup |
| `ashi-review` | Shadow | Batch trail in time order, with what needs the person pinned at the top |
| `ashi-announcer` | Light | The page's **only** live region |

`@ashiato/elements` defines only `ashi-mark`, `ashi-review` and `ashi-announcer` (D61, D67). The site builds its own confirm step.

Rules:

- Components read the ledger and nothing else. No component calls site APIs directly.
- Elements find their ledger through `connect(source, { name? })` from `@ashiato/elements`, plus an optional `ledger="<name>"` attribute. No global variable. A site's own components bind with `subscribe(host, events, fn)`.
- `source` is a `LedgerSource` (declared in `@ashiato/elements`, not the core): `ReviewSource`'s members plus `get` and listeners for `change`, `batchstart`, `batchend`, `human`, `active`. A `Ledger` satisfies it unchanged (type test); so does `remoteLedger` from `@ashiato/remote`. `keep` may return a promise, and elements await it. Elements use only these members, read through `binding.source`; `binding.ledger` is the `Ledger` or `null` for a proxy, so no element may depend on it. Adding a member to `LedgerSource` breaks every proxy: treat it like `ReviewSource`.
- Site-facing text comes from `connect(source, { name?, text? })` (`ConnectText`, D69), written by the site, never by the agent: `mark`, `working`, `title`, `reversibleNote`, `finalNote`, `gateNote`, `gotoLabel`, `harnessLink`, `siteLink`, `declinedNote`, `pinned`, `batch` and `human`. A string may contain `{agent}` (the batch actor's name); a function returning `undefined` uses the default; `""` shows or says nothing, except button and link labels and the panel heading (`working`, `title`), which keep their defaults. `human(kind, record, detail)` gets the `human` event detail third, so a site can word `revert-all`. The refused-action line, "Needs you", the reads step and "Can't be undone now" are built in.
- `ashi-mark` stays light DOM. It must never sit between a `<label>` and its control or break any IDREF. Do not "upgrade" it to shadow DOM.
- `ashi-mark` marks only `applied` records. It draws a light-DOM text badge (`.ashi-mark-badge`, last child) by default; there is no attribute to turn it off (a site that hides it with CSS must show a text label itself). `text.mark` is a string or a map from the oldest applied record's action. The suffixes " · check this" and " · you kept this" are fixed.
- `ashi-review` reads only a `ReviewSource` (`batch`, `current()`, `summary()`, `revert`, `revertAll`, `keep`, `change`/`batchstart`/`batchend` listeners), never other `Ledger` methods. It never confirms or declines. A flagged row shows its flag's reason as written, with no "Agent:" prefix (the site writes it). Its go-to button fires a cancelable `ashi-review-goto` event, which the site answers by taking the person to its own confirm step. `surface="harness"` has no confirm, decline or go-to-confirm control at all; it links to `confirm-href`. `actions="none"` (read-only, D41) renders no Undo, Undo all or Keep at all, not even hidden, and no "you can undo" note; `actions="undo"` drops only Keep; switching hands focus from a removed control to its row (Undo all: the title). `review-href` adds a link with the site's `text.siteLink` text ("Review and undo on the site" by default). An applied record past its `reversibleUntil` shows as final ("Final", no Undo); Undo all counts what `revertAll` would undo before it stops (applied records from the newest down to the first past its time) and is hidden when that is none; a change outside `current()` (an earlier run's confirm on the same item) can stop `revertAll` sooner, and its reason shows in the footer; the element re-renders when the next limit runs out. Elements judge time by the page clock; the server ledger's refusal always wins. Keyed updates: a focused control survives agent changes; after the person's own undo, focus goes to that item's row, which starts with the announcer's line for it (hidden text, cleared when focus leaves). No `batch` attribute. The pinned list holds only records that need the person (flagged and still `applied`, or irreversible and `pending` or `failed`); its entries jump to their step and never act themselves. The trail is in `seq` order, reads between changes are one counted step, and an agent's change never scrolls the panel or moves focus. With `collapsible` the whole folded bar is one `<button aria-expanded>` with a fixed name that includes the counts; only the person folds or unfolds it (`folded` attribute, `ashi-review-fold` event). Plain rows carry no "changed by agent" text in the panel (the title names the actor): state words only ("Check this", "You kept this", "Undone"). Undo all is hidden when one change is all there is. Sans-serif from `--ashi-font` only: no monospace, uppercase or strikethrough; focus ring `--ashi-focus`; logical properties only; 36px minimum controls. Focus follows only the person's in-flight actions in the element (that action's control, its row, or Undo all), never another surface's change. When `revert`, `keep` or `revertAll` returns `ok: false`, it shows the reason as text in that item's row (or the footer for Undo all) and dispatches a bubbling, composed `ashi-review-refused` event (`{ kind: "revert" | "keep" | "revert-all", id?, reason }`); no event for a partial Undo all (`reverted > 0`). It has no live region of its own. `refresh()` re-renders with the current options; sites call it when text read at render time changes (e.g. a brand switch), never `connect()` again.
- The site's server is the gate, not an element: it issues a single-use challenge bound to the record and its frozen `after` (never a browser-made nonce), checks user verification, origin and RP ID, and carries out exactly the verified content, once. Page script alone must never be able to enrol a passkey. A plain button is not consent.
- A waiting order is never edited in place (D45, D64): any later cart change, by the person or the agent, cancels it.
- Only `ashi-announcer` speaks. Every other component must not use `aria-live`, `role="status"` or `role="alert"`.
- `ashi-announcer`: silent during a run, one summary at `batchend`, then one line per human action (undo, keep, confirm, decline, and one line for an Undo all), plus one line per `ashi-review-refused` from a `ashi-review` bound to the same ledger name (listened for on its document). Queue with a minimum gap; never flood. A line answering the person waits until the page's other live regions have been quiet for 600 ms (at most 2 s).
- One announcer per ledger. A second one stays silent (no region) and warns. Every message is also a bubbling `ashi-announce` event, so logs and tests never read the live region to count.
- Every action control's accessible name includes the item: `Undo: Swapped oat milk for almond milk`, not `Undo`. That covers the harness link: `<harnessLink>: <summary>`. In `ashi-review`, rows whose summaries are the same get " (1)", " (2)"… in their text and in every control's name, numbered in the order the agent made them; a summary used once gets no number.
- Agent actions never move focus.
- In frameworks the elements are plain tags, never wrapped in a framework component. Allowed: compiler config that marks `ashi-*` as custom elements (Vue's `isCustomElement`) and the types in `@ashiato/elements/jsx/react` and `@ashiato/elements/jsx/vue` (`@ashiato/elements/jsx` loads both; each framework entry needs only its own framework, so it checks with `skipLibCheck: false`; types only: load it through `compilerOptions.types` or `import type {}`, never a plain import). The shared attribute and event types live in `src/jsx-shared.d.ts`, with no framework import. React 19 events are `on` plus the event name as written (`onashi-review-refused`); Vue's are `@ashi-review-refused`. Keep one stable element as `ashi-mark`'s child so the framework never appends after its badge.

## 3. Theming contract

**Tokens.** Source is DTCG JSON, compiled to CSS custom properties. Components read only `--ashi-*`, always with a fallback equal to the token's default: `var(--ashi-agent-ink, #2346c8)`.

- Source `packages/elements/tokens/ashiato.tokens.json`; compiled `dist-tokens/ashiato.css` (`:root` in `@layer ashiato`).
- Dark values for the defaults: `tokens/ashiato.dark.tokens.json`, the page tokens only (`surface`, `text`, `muted`, `border`, `agent-wash`, `flag-wash`); the inks and the panel- tokens are the same on a light and a dark store. A test checks the set and WCAG contrast (panels 4.5:1 for text and 3:1 for the trail line; page stripes 3:1). Compiled into the same file: they apply under `prefers-color-scheme: dark` unless the root says `data-theme="light"`, and always under `data-theme="dark"` on the root (the attribute the MCP Apps SDK's `applyDocumentTheme` sets). Provenance stays in the shapes, never in the colour change.
- Brand themes are site data, not package exports: `<brand>.tokens.json`, plus `<brand>.dark.tokens.json` with only the tokens that change in dark mode, compiled to `<brand>.css`. Their folders are config in `scripts/build-tokens.ts` (the grocery brands live in `examples/grocery/tokens/`). They set `--ashi-*` tokens only.
- Manifest `packages/elements/ashiato.manifest.json`: tokens generated from the DTCG source; states and parts from `contract/elements.json`. Change states or parts there, never in the manifest.
- After any token, state or part change, run `pnpm build:tokens` and commit the output. `test-node/contract.test.ts` fails on drift.

| Token | Meaning |
| --- | --- |
| `--ashi-agent-ink`, `--ashi-agent-wash` | Changed by an agent |
| `--ashi-flag-ink`, `--ashi-flag-wash` | Needs a look (agent judgment call) |
| `--ashi-gate-ink` | Irreversible |
| `--ashi-surface`, `--ashi-text`, `--ashi-muted`, `--ashi-border` | Neutrals of the store's page (`ashi-mark` reads these and the washes) |
| `--ashi-panel-surface`, `--ashi-panel-text`, `--ashi-panel-muted`, `--ashi-panel-border` | Ground of the shadow-DOM panels (dark by default on every store) |
| `--ashi-panel-agent-wash`, `--ashi-panel-flag-wash` | Tints inside the panels |
| `--ashi-trail-ink` | The trail line and lookup dots in `ashi-review` |
| `--ashi-on-ink` | Text on a filled ink (the mark tag) |
| `--ashi-focus` | Focus ring on panel controls (2px solid, 2px offset) |
| `--ashi-radius`, `--ashi-font`, `--ashi-font-mono` | Shape and type; every corner derives from `--ashi-radius` (panel +4px, tags −2px, state glyphs never use it); `--ashi-font` is a real stack and the panels never use `--ashi-font-mono` |

The panels read their ground from the `panel-` tokens; `ashi-mark` reads `surface`, `text`, the washes and the inks.

Adding a token is a minor version. Renaming or removing one is a major version.

**States.** Set through `ElementInternals.states` and mirrored as `data-state-<name>` attributes.

- `ashi-mark`: `agent-applied`, `agent-flagged`, `agent-active`, `reviewed`
- `ashi-review`: `has-flagged`, `running`

**Parts.** Public API, versioned like props. Renaming a part is breaking.

- `ashi-review::part(panel | header | group | item | item-flagged | item-gate | change-<action> | before | after | action | pin | pin-glyph | pin-gate | reads)` (`change-<action>` is on a plain applied row only; `pin` and `reads` are additive: the pinned list and a grouped-reads step; `group` is the trail)

**Provenance is shown by form, not colour alone.** Every agent state has a fixed shape (stripe, badge shape) **and** text ("Changed by agent", "check this"). Brands change token values, never the shapes or the text pattern, with one exception (D65): a site may swap the plain "changed" glyph per action and the "waiting for you" square for its own icons. The words, stripes and the "check this" diamond stay. No sparkles, glows or gradients for agent states. Emphasis scales with risk: flagged and irreversible are louder than applied.

Respect `prefers-reduced-motion`: no pulsing or transitions when it is set.

**Storybook:** every manifest state needs a story reached through a real `Ledger`. See "Storybook" in `packages/elements/skillex/private/elements-contract.md`.

## 4. Adapters

Adapters live in their own packages and depend on the core. The core never imports an adapter.

- **WebMCP** (`@ashiato/webmcp`): `webmcp(ledger, opts).wrapTool(def, { risk, describe, after?, revert?, creates?, action? })`. Feature-detect `document.modelContext`, fall back to `navigator.modelContext`. Every call writes one record and returns `{ content: [{ type: "text", text }] }` holding only that call's status line (plus the site's own text for reads and reversible results, and the site's own `structuredContent` passed through unchanged on those two paths, never on a refused, failed or pending call); pending, refused and failed calls say so in their own line, and only the site's finish tool returns `toAgentText()` (D32). The record's `after` is the call's arguments, or the site's optional `after(args)` (use it to freeze what the person approves, e.g. cart lines and total); `describe(args)` is site-written and a throw is `isError` with "Nothing was changed." Irreversible tools run `execute` only at confirm. Optional `undoForMs`, `current` and `canRevert` pass to `register` (D48); the grocery tools set 7 days and refuse a quantity or substitute undo when the cart line changed since. A reversible tool with neither `current` nor `canRevert` gets a one-time `console.warn`. `execute(after, options)` gets WebMCP's `{ signal }` plus `options.record` (a copy of the record); use `record.id` as the idempotency key and server binding. It is awaited, so a failed confirm-time call leaves the record `failed`. Calls join a site-started run, else the bridge starts one and ends it after `idleMs` (default 45 s) or the site's `finishTool`. `bridge.resume()` takes over a running run with the bridge's own actor (one carried to this page by `import(records, { running: true })`) and starts its idle timer at once; anything else returns `false` and changes nothing. The bridge exposes no confirm, decline, undo or keep tool. Register with an `AbortSignal` so tools unregister cleanly (the 2026-11 draft has no unregister method); aborting also retires the bridge, so stale tools refuse. `register` never rejects (`{ registered, failed }`).
  - **Annotations (D53).** `risk` may be left out only when the site's own `def.annotations` imply one: `readOnlyHint: true` → read, `destructiveHint: false` with a `revert` → reversible, any other risk hint → irreversible; none and no `risk` throws. An explicit `risk` wins, but never one that lowers the annotations (`consequentialHint: true` floors at irreversible; `readOnlyHint: false` or any `destructiveHint` floors at reversible, so never on a read): that throws at `wrapTool`, fix one or the other. Reads always offer `readOnlyHint: true`. Never set risk from another server's `tools/list` annotations (MCP: untrusted hints). Irreversible tools always offer `consequentialHint: true` and `destructiveHint: true`; an MCP server passes the bridge's annotations through with MCP's names, never hard-coded hints.
- **Remote ledger and MCP Apps** (`@ashiato/remote`, `@ashiato/mcp-app`; private, frozen). Still binding: agents get no confirm or decline tool; person routes (confirm included) refuse agent credentials; records leave the server redacted; tool results always carry meaningful text. Remote ledger: one ledger per person or session; `authorize(request, route)` on every route, reads included; refuse any `Authorization` header; require `x-ashiato: 1` and a same-origin `Sec-Fetch-Site` or allowed `Origin`; no CORS headers; JSON bodies cut off past 64 KiB; no `record`, `register`, `startBatch`, `endBatch` or `setActive` route; records are redacted per subscriber, and the `challenge` reply's `content` is the one place `after` goes out by default, to the person's own page. MCP Apps: one self-contained file served as `ui://ashiato/review`; `/mcp` takes only the bearer token and never reads cookies, person routes only the cookie; agent-tool results repeat their text as `structuredContent.text` (the first key) and `structuredContent.ashiato` holds only default `export()` records, `summary()`, `batch`, `protocol` and `status`; Undo, Undo all and `review_state` are app-only tools, with no keep, confirm or decline tool; the capability token travels only in `_meta` and the server enforces its scope (without it the panel is read-only).
- **Vercel UI SDK** (beta): changes with source `"agent"` become records; its cancel maps to `revert`, its approve to `keep`.
- **AP2 / Web Bot Auth:** later. AP2 adds `{ kind: "ap2-mandate", id }` to `record.refs`; Web Bot Auth fills `actor.operator`. Treat `actor.name` as an unverified label.

- **Future protocols** (e.g. agent-to-company protocols with their own approvals): not in v1, but nothing in the core may assume a fixed list of protocols. Keep these seams generic: `record()` input, `refs: { kind, id }[]` for a protocol's own ids (the adapter names its `kind`; the core never reads it), site-supplied `verify` as the proof check, open `actor.via`, random stable record ids, `export()`. An adapter may add proof, identity or inputs; it may never lower a registered risk or confirm on the agent's word. Don't add protocol-specific fields to the core record.

Spec APIs move fast. Before writing adapter code, check the current spec or package docs rather than relying on memory.

**The Ashiato protocol** (`docs/PROTOCOL.md`, JSON Schemas in `protocol/`, version 0.1, D51): the wire shapes of records, snapshots, events and the MCP view, the gate, and the rules for a host that draws them (state as words, one summary per run, the status line shown once, action names with the item, focus never moved, unfinished work never called done, never confirm).

- Everything a package sends to another surface validates against the schemas: `export()` records, the remote snapshot and SSE messages, `structuredContent.ashiato`. `protocol.test.ts` in core, remote and mcp-app checks it (Ajv, dev dependency only).
- The schemas are strict, to test senders (no unknown fields; risk ties to status; the redacted shape has no `before`, `after`, `refs` or `actor.operator`). Readers ignore fields they don't know.
- A new wire field is additive: add it to the schema in the same change, marked "added in 0.1" (or the next minor), and to `PROTOCOL.md`. Removing or renaming a field, or changing its meaning, needs a new major version and the maintainer.
- `docs/API.md` stays the TypeScript API; shapes and host rules live in `PROTOCOL.md`; reasons stay in `docs/SPEC.md`, which is the source of truth (the claude.ai artifact is historical, D55).

## 5. Verification

Every change to a component or the ledger must keep `@ashiato/verify` green:

1. `ariaSnapshot()` before a scripted run (fake tool calls, no model, no network).
2. Replay the run, take a second snapshot, read `ledger.export()`.
3. For each non-read record: the target label appears in the diff, the state is exposed in text, and the item is keyboard-reachable from `ashi-review`.
4. Exactly one announcement for the run. Focus did not move.
5. Every irreversible record is still `pending`.

`verifyRun` from `@ashiato/verify` runs these checks and returns failures (`label-in-diff | state-in-text | keyboard | announced-once | one-live-region | focus-kept | still-pending | page-error | focus-on-load`) instead of throwing. Without `run` it is the no-run mode for pages the person opens with no agent running (a standalone confirm page): `focus-on-load` (focus on the page's `focus` locator, never an action control), `state-in-text` per `ashi-review` row in words, `keyboard`, nothing announced, at most one live region, no page error. The keyboard check owes no Undo past `reversibleUntil` and no go-to-confirm past `expiresAt`. `examples/mcp-server`'s confirm page passes it; `settleMs` never drops below the announcer's `min-gap-ms`, `timeoutMs` bounds the wait for announcements. Checks read `records()` (`export()`), never the DOM, to know what changed; `ashi-review`'s own text never counts as the site naming a target. A new check needs a fixture in `packages/verify/fixtures/` that breaks exactly that rule. `examples/grocery/test/verify.spec.ts` runs it for the grocery story. Keep it green.

`replyCheck(reply, records, opts)` in `@ashiato/verify` (pure; also `@ashiato/verify/reply`) lints an agent's reply against `export()` records: `reply-no-false-done`, `reply-mentions-pending`, `reply-counts`. It is a lint, not a proof, and never decides what happened (that is the records). The site adds its own done-words, not-done words and count nouns to the English defaults. A new check needs an honest reply and a lie in `packages/verify/fixtures/replies.ts`, the lie failing exactly that check. `examples/mcp-server`'s e2e test keeps an honest scripted reply passing and a lie failing exactly `reply-no-false-done`.

## Anti-patterns (reject in review)

Listed in `packages/core/skillex/private/core-invariants.md` and `packages/elements/skillex/private/elements-contract.md`.
