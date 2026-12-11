---
name: ashiato-ledger
description: "How to use the @ashiato/core Ledger so every agent action is recorded with a risk, a before value and honest text. Use when adding an agent tool, registering an action, or writing what an agent or the person is told about a run."
topics: [ledger, risk, undo, agent-text]
tags: [ashiato, core, public]
---

# Using the Ashiato ledger

`@ashiato/core` has one `Ledger`. Every agent action becomes a change record on it before anything on the page changes. The page, the agent's text and the person's status line all read those records.

## The three rules

1. Reversible actions never prompt. They apply now, keep `before`, and the person can undo them.
2. No `before` means not reversible. A `reversible` record with no `before` is held as `irreversible`. Never invent a `before`.
3. Agents can't confirm. `ledger.confirm(id, proof)` is the only way to `confirmed`. It needs a challenge from `ledger.challenge(id)` and a proof the site's `verify` option accepts. With no `verify`, nothing confirms. Your site runs its own confirm step; Ashiato does not provide one.

## Steps

1. Make the ledger.
   ```ts
   import { Ledger } from "@ashiato/core";

   const ledger = new Ledger({
     verify: ({ record, challenge, proof }) => checkOnServer(record.id, challenge, proof),
     stepTimeoutMs: 10_000,
   });
   ```
   `verify` is your server's check of the person's proof. `stepTimeoutMs` gives up on a handler or `verify` that never settles.
2. Register each action once, with its risk. The site sets the risk. A call can raise it, never lower it.
   ```ts
   ledger.register("cart.set", {
     risk: "reversible",
     apply: r => { /* change the site */ },
     revert: r => { /* put r.before back */ },
   });
   ```
   - `read`: logged only.
   - `reversible`: needs `apply` and `revert`. Applied now, status `applied`.
   - `irreversible`: needs `apply` (`register` throws without it). Held as `pending`; `record()` never applies it, `confirm()` does.
   - Optional: `creates: true` (undoing it also undoes later records on the same target), `undoForMs`, `canRevert(record)`.
3. Start a run, record each change, end the run.
   ```ts
   ledger.startBatch("Reorder my usual groceries", { kind: "agent", name: "Shopping agent", via: "webmcp" });
   const record = await ledger.record({
     action: "cart.set",
     target: { id: "line-eggs", label: "Free-range eggs" },
     before: { sku: "eggs", qty: 0 },
     after: { sku: "eggs", qty: 2 },
     summary: "Set free-range eggs to 2",
   });
   ledger.endBatch();
   ```
   `record()` throws, and stores nothing, with no running run, an unregistered action (reads too), a missing summary or a failed `apply`.
4. Undo and keep are the person's. `ledger.revert(id)`, `revertAll()` and `keep(id)` return `{ ok }`. A refusal has a `reason` for display. Branch on `ok`, never on the wording.
   - `keep(id)` works only on a flagged, `applied` record. Flag one by passing `flag: { reason }` to `record()`.
5. Give an irreversible action an `expiresAt` so an unanswered request does not wait forever.

## What to tell the agent and the person

- `ledger.toAgentText()` (or `agentText(summary)`) is what a tool returns to the agent. `statusLine(summary, text?)` is the line for the person. Both come from the same counts.
- Neither describes pending, failed, expired or undone work as done. Do not write your own text that does. Tool results for pending work should say "waiting for the person" and "do not report as done".
- `statusLine` takes your own wording per part (`StatusText`). The same rule binds your wording.

## Sharing records

`ledger.export()` redacts by default: no `before`, `after`, `refs` or `actor.operator`. Send exported records to other surfaces, never raw event details (event `detail` is not redacted).

## Mistakes to avoid

- Reading the page to work out what an agent changed. Read the records.
- Lowering a registered risk from a call or from an agent's arguments.
- A `reversible` action with a `revert` that cannot restore `before`.
- A confirm button an agent could press.
- Calling a handler twice for retries: use the record `id` as the idempotency key.
- Handlers that never settle. Set `stepTimeoutMs` on the ledger.
- Branching on a refusal's `reason` text.
