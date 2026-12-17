---
name: ashiato-ledger
description: "How to use the @ashiato/core Ledger so every agent action is recorded with a risk, a before value and honest text. Use when adding an agent tool, registering an action, or writing what an agent or the person is told about a run."
topics: [ledger, risk, undo, agent-text]
tags: [ashiato, core, public]
---

# Using the Ashiato ledger

`@ashiato/core` has one `Ledger`. Every agent action becomes a change record on it before anything on the page changes. The page, the agent's text and the person's review view all read those records.

## The three rules

1. Reversible actions never prompt. They apply now, keep `before`, and the person can undo them.
2. No `before` means not reversible. A `reversible` record with no `before` is held as `irreversible`. Never invent a `before`.
3. Agents can't confirm. `ledger.confirm(id, proof)` is the only way to `confirmed`. It needs a challenge from `ledger.challenge(id)` and a proof the site's `verify` option accepts. With no `verify`, nothing confirms. Your site runs its own confirm step; Ashiato does not provide one (see "Building your confirm step" below).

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
   - Optional: `creates: true` (undoing it also undoes later records on the same target), `undoForMs`, `current(record)`, `canRevert(record)`.
   - `target.id` names exactly the thing `before` describes (one cart line, not the whole cart).
   - With `@ashiato/webmcp`, `bridge.wrapTool` registers the tool's action for you. Don't also call `register` for it: a second registration of the same action throws.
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
   `record()` throws, and stores nothing, with no running run, an unregistered action (reads too), a missing summary, a failed `apply`, or a run that is already final (an action in it was confirmed; call `startBatch()` for a new run).
4. Undo and keep are the person's. `ledger.revert(id)`, `revertAll()` and `keep(id)` return `{ ok }`; `revertAll()` also returns `reverted`, and `ok: false` with `reverted > 0` means it stopped part way. A refusal has a `reason` for display. Branch on `ok`, never on the wording.
   - Undo goes in order per target: an older change can't be undone while a later change to the same `target.id` stands ("Undo that change first"). Undo the newer one first; `revertAll()` already goes newest first.
   - The ledger only sees its own records. If the person or anything else can change the thing too, add `current` so an undo never puts back a stale `before`. It returns the live value in the same shape as `record.after`; the ledger refuses the undo when it differs:
     ```ts
     // Same shape as the `after` you recorded.
     current: r => {
       const { sku } = r.after as { sku: string; qty: number };
       return { sku, qty: cart.get(sku)?.qty ?? 0 };
     },
     ```
     Use `canRevert(record)` for any other precondition (`true` lets the undo run, a string is the reason it can't).
   - `keep(id)` works only on a flagged, `applied` record. Flag one by passing `flag: { reason }` to `record()`.
5. Give an irreversible action an `expiresAt` (pass it to `record()`) so an unanswered request does not wait forever.
6. Optional: add `describe(input)` to a handler. It returns site-written `summary`, `beforeText` and `afterText`, so the person never reads agent-written text.

## Building your confirm step

Ashiato holds the action; your site's own page lets the person approve it. Get these right:

1. **Run exactly what was approved.** `apply(record)` runs at confirm with the record's `after`, frozen when the call was made. Pass `record.after` and `record.id` (the idempotency key) to the server call. If your existing function takes neither (`placeOrder()` reading the live cart), change it: as is, it charges what the cart holds at confirm, not what the person approved.
2. **The proof must be something only the person has.** A click is not proof: an agent that drives the browser can click too. Show the person `challenge.content` (exactly what they approve) and have them sign with a passkey or a payment mandate, then check it on your server in `verify`. `verify` returns exactly `true` to accept.
   - The ledger's `nonce` is made in the browser, so on its own it proves nothing to your server. Have the server issue its own single-use challenge for this record and its `content`, sign that, and check in `verify` that the signature covers this record and this content.
   ```ts
   const c = ledger.challenge(record.id);            // single use
   if (!c.ok) return showReason(c.reason);
   const proof = await signWithPasskey(c.challenge.nonce);
   const res = await ledger.confirm(record.id, proof); // your verify checks it on the server
   ```
3. **Handle every outcome.** `pending`: offer confirm and decline. `failed` (the action ran and failed, or the page reloaded mid-confirm): show `record.error`, offer retry (a new `challenge`, then `confirm`) and decline. `expired`, `declined`, `confirmed`: say so; nothing to do.
4. **Open it from the panel.** `ashi-review`'s "Review and confirm" fires `ashi-review-goto` with `detail.id`: show your confirm step for that record.
5. **Don't rebuild the step while the person is in it.** Ledger events keep coming while they read; re-rendering the step on each one moves their focus. Update text in place, or ignore events until they act.
6. **One held action at a time per thing.** If the agent calls the same irreversible tool twice, two records wait and the person could approve both (a double charge). Refuse the second call while one is still `pending`, `confirming` or `failed` (see the webmcp skill), or show both clearly as two separate charges.
7. **Messages in your step.** Put status text where focus is, or in plain text. A `role="status"` or `aria-live` region of your own makes `ashi-announcer` hold back its lines about the person's own actions (for a few seconds at most) while yours keeps changing.

## What to tell the agent and the person

- `ledger.toAgentText()` is what a tool returns to the agent. It gives counts only.
- For the person, render the records with `@ashiato/elements`, or write your own text from `ledger.summary()`.
- `toAgentText()` never describes pending, failed, expired or undone work as done, and the same rule binds your own text. Tool results for pending work should say "waiting for the person" and "do not report as done".

## Sharing records

`ledger.export()` holds the latest run plus records from earlier runs still waiting for the person, and redacts by default: no `before`, `after`, `refs` or `actor.operator`. Send exported records to other surfaces, never raw event details (event `detail` is not redacted).

## Mistakes to avoid

- Reading the page to work out what an agent changed. Read the records.
- Lowering a registered risk from a call or from an agent's arguments.
- A `reversible` action with a `revert` that cannot restore `before`.
- Leaving out `current` (or `canRevert`) for a value the person can also edit: the undo would write over their edit.
- A confirm button an agent could press.
- Retrying a real server call without using the record `id` as the idempotency key.
- Handlers that never settle. Set `stepTimeoutMs` on the ledger.
- Branching on a refusal's `reason` text.
