---
name: core-invariants
description: "Rules for changing @ashiato/core: the status state machine, locks, timeouts, cascades, import(), and the frozen-API process. Use before editing packages/core/src or its tests."
topics: [core, state-machine, locks, frozen-api]
tags: [ashiato, core, private]
---

# Core invariants (contributors)

The ledger is the single source of truth. `packages/core` has no DOM and imports no adapter. If a task seems to need breaking a rule here, stop and ask the maintainer. Reasons: `docs/SPEC.md`. The contract skill's section 1 has the other core rules (`revertAll`, `export()`, `import()`, undo limits).

## Test first

Every invariant has a unit test. Write the failing test, then the code. `pnpm --dir packages/core test` runs them. The state machine lives in `docs/SPEC.md` ("Status state machine") and `packages/core/test/model.ts`; `state-machine.test.ts` checks the real ledger against it. Any status change not in that table is a bug. Change the table and the code together.

## Policy

- `read` is `done` and logged only. `reversible` is `applied` now, undoable. `irreversible` is `pending` and never applied by `record()`.
- Risk is set at `register`. A call may raise it (`RecordInput.risk`), never lower it. Unregistered actions are refused, reads included.
- No `before` is irreversible (the policy applies it in `record()`). Never invent a `before`.
- `confirm(id, proof)` needs a challenge from `challenge(id)` and a `verify` that accepts the proof. No verifier, no confirm. Nothing an agent or a test that mimics one runs may hold a valid proof.
- Records are built from an allow-list. Anything handed out is a copy. Ids are random; a duplicate throws. `refs` keeps only non-empty string `kind` and `id`, else `record()` throws and stores nothing.

## Locks and timeouts

- Only handler steps take locks. A running undo covers its record, the later records its cascade can still change, the batches of the records it could revert, and its target. A running confirm or agent `apply` covers its record, its batch and its target.
- A step is refused if a running one covers its record, if one is a confirm and the other covers the confirm's batch, or if one is an undo and both cover the same target. People get "Another action on this is still running. Try again when it finishes."; `record()` throws instead. `decline`, `keep` and `challenge` take no lock.
- Handlers and `verify` must settle. Without `stepTimeoutMs` a hung step holds its lock for good. With it: a timed-out undo is refused and stays `applied`; a timed-out `verify` is refused and the record goes back; a timed-out confirm `apply` becomes `failed`; a timed-out agent change throws and stores nothing. Every timeout releases the lock. Handlers use the record id as their idempotency key, since the step may still finish.
- In-flight statuses (`reverting`, `confirming`) refuse a second action. A failed undo stays `applied`; a failed confirm becomes `failed`, never `confirmed`.

## Cascades and batches

- `revert` on a `creates: true` action cascades to later records with the same `target.id`: `applied` becomes `reverted` (`revertedBy: "cascade"`, own handler not called), `pending` becomes declined. The cascade covers the records that existed when the undo started. State settles before events fire.
- Confirming ends the batch; every other record in it is final. Pending and failed records stay in view across runs until the person decides.
- `revertAll({ batch? })` reverts the batch's applied records newest first, under one lock, and stops at the first failed or timed-out undo. It fires one `human` event of kind `revert-all` after all state has settled.
- Undo in order: an undo is refused while a change on its target that landed after it stands (later applied, or confirmed later; the ledger keeps a private landing order, since a confirm lands after records made later; a confirm stores `confirmedAfterSeq` so `import()` rebuilds it). A `creates` undo's own cascade doesn't count. `state-machine.test.ts` checks it as invariant 9 and with a per-target value.
- Undo limits: `reversibleUntil`, `Handler.current` (live value must equal `record.after`, by `canonical`) and `Handler.canRevert` refuse an undo with `ok: false` and no event; `current` runs first, both under the lock and within `stepTimeoutMs`. They do not apply to cascaded records.

## import()

Loads full stored records into a fresh ledger: once, only with no records and no running batch, after `register`. It fires no events and throws, storing nothing, on an unregistered action, a duplicate id or seq, or a record the policy could not have made. `reverting` returns as `applied`; `confirming` returns as `failed` ("interrupted"), never `confirmed`. `import(records, { running: true })` carries a run to the next page. It never invents an `expiresAt`.

## Text

`toAgentText()` and `statusLine()` (in `@ashiato/mcp-app`) never describe pending, failed, expired or undone work as done. Same rule for any text you add. `export()` redacts with an allow-list by default; adapters use `export()`, never raw event details.

## The frozen API

The public API of `@ashiato/core` is frozen. `docs/API.md` lists it and says what is breaking. `packages/core/test/api.test.ts` holds hand-written lists (exports, `Ledger` members with arity, `LEDGER_EVENTS`, `STATUSES`, `HUMAN_KINDS`, `RISKS`) and type-equality checks.

- Additive (a minor version): a new export, method, optional option or optional output field, a new event type (add it to `LEDGER_EVENTS`). Update `docs/API.md`, `docs/SPEC.md`, the contract skill and `api.test.ts` in the same change.
- Breaking (needs the maintainer's agreement and a major version): removing or renaming anything, narrowing an input, widening an output union, a new required field, a changed SPEC rule a correct site relies on.
- Edit the `api.test.ts` lists by hand, for a planned change only. Never regenerate the snapshot.
- Refusal reasons are display text, not API. Branch on `ok`, never on `reason`.
- The core never names a protocol. An adapter's ids go in `record.refs` as `{ kind, id }`.
- A new wire field is also added to the schemas in `protocol/` and `docs/PROTOCOL.md`.

## Anti-patterns

- Reading the DOM to find out what an agent changed.
- A confirm an agent could perform.
- An adapter type or import inside `packages/core`.
- Tool text that says "done" for anything pending.
