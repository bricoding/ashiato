---
name: on-hold-work
description: "What is on hold in the Ashiato repository (Version 2) and how to treat it. Use when a task touches ashi-confirm, ashi-presence, history, verify-sr, the token report, remote, mcp-app, or the confirm ceremony."
topics: [on-hold, version-2]
tags: [ashiato, repo]
---

# On-hold work

Version 2 (accepted 2026-12-03, D56 to D64 in `docs/SPEC.md`) puts new work into undo and provenance on the site page. These are on hold: keep them working, do not extend them.

- `ashi-confirm` and `ashi-presence` (from `@ashiato/elements/on-hold`)
- `@ashiato/history`, `@ashiato/verify-sr` and the token report tests
- the confirm ceremony UI and the NVDA run

`@ashiato/remote` and `@ashiato/mcp-app` are private and frozen (SPEC D59, D60). They stay for the sample MCP server: keep them working, no new work. `pnpm test` still runs them.

## Rules

- Fixes only. No new features, options or states.
- `pnpm test` skips this work. `pnpm test:on-hold` runs exactly it (it sets `ASHIATO_ON_HOLD=1`). Run it when you change anything these depend on.
- The core rules are unchanged: agents can't confirm, risk is the site's, no `before` is irreversible.
- Do not add on-hold features to the published packages' public docs or skills.
- Never run `@guidepup/setup` or `test:sr` locally.

## Notes per area

Full detail is in `docs/SPEC.md`.

### ashi-confirm and the server gate

- `ashi-confirm` calls only `challenge`, `confirm` and `decline`, and awaits each. It requires WebAuthn with user verification; `verify="ap2"` never confirms.
- What is approved (`items(record)`) is built only from the record's frozen `after`. Default focus is never on the confirm action. No live region.
- The server's challenge is random, short-lived, single-use and bound to `{ recordId, content, nonce }`, used up on every attempt. A repeat for a record already carried out is a retry, not a second action.
- Enrolment sits behind the site's own sign-in and step-up, and is never open during a run.

### ashi-presence

One line of text, `scope` attribute, words from `connect(…, { presence })`, state `active` during a run. Never a live region. Its pulse stops under `prefers-reduced-motion`.

### Remote ledger

- One ledger per person or session. `authorize(request, route)` on every route, reads included. Refuse any request with an `Authorization` header.
- Require `x-ashiato: 1` and a same-origin `Sec-Fetch-Site` or allowed `Origin`. No CORS headers. Actions take a JSON body, cut off past 64 KiB. No `record`, `register`, `startBatch`, `endBatch` or `setActive` route.
- Records are redacted per subscriber (`redactValues` by default). The `challenge` reply's `content` is the one place `after` goes out by default, to the person's own authorized page. `confirm` still needs the server ledger's `verify`.

### MCP Apps

- One self-contained file served as `ui://ashiato/review`. `/mcp` takes only the bearer token and never reads cookies; person routes take only the cookie.
- Agent-tool results repeat their text as `structuredContent.text` (the first key). `structuredContent.ashiato` holds only default `export()` records, `summary()`, `batch`, `protocol` and `status`.
- Undo, Undo all and `review_state` are app-only tools. No keep, confirm or decline tool. The capability token travels only in `_meta`; the server enforces its scope (person, batch, `revert`/`revert-all`, minutes). Without it the panel is read-only.
- Known risk: whoever holds the MCP bearer token can undo within the token's batch.

### History

- `keepHistory(ledger, store, { person })` is the one place full records leave the ledger. `openBatch` returns null for anyone else's run.
- History routes take the person's cookie only and check ownership before reading anything.
- An email never carries a one-click undo or confirm: `receipt()` has one link, to the site's signed-in history page. Agent text is escaped.

### Token report

Compares runs with and without Ashiato. Every number is labelled an estimate, is never a CI gate, and no saving is claimed before an exact count.

### Screen-reader diff (verify-sr)

- `transcriptCheck` is pure. What changed comes from `export()` records, never from what was spoken.
- A new check needs a fixture in `packages/verify-sr/fixtures/` that breaks exactly that check.
- Guidepup stays pinned. The real screen reader runs only in CI.
