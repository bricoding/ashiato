---
name: ashiato-webmcp
description: "How to expose a site's tools to agents through WebMCP with @ashiato/webmcp so each call writes a change record. Use when adding or changing a WebMCP tool, choosing its risk, or writing what a tool returns."
topics: [webmcp, tools, risk, agent-text]
tags: [ashiato, webmcp, public]
---

# Using the Ashiato WebMCP bridge

`webmcp(ledger, options)` makes a bridge. Every tool call an agent makes writes one change record. WebMCP is a draft and few agents use it yet.

## Steps

1. Make the bridge.
   ```ts
   import { webmcp } from "@ashiato/webmcp";

   const bridge = webmcp(ledger, { actor: { kind: "agent", name: "Shopping agent", via: "webmcp" } });
   ```
2. Wrap each tool. The site sets `risk`. The agent's arguments never do.
   ```ts
   const setQuantity = bridge.wrapTool<{ sku: string; qty: number }>(
     { name: "set_quantity", description: "...", inputSchema: {...}, execute: ({ sku, qty }) => setQty(sku, qty) },
     {
       risk: "reversible",
       describe: ({ sku, qty }) => ({
         target: { id: `line-${sku}`, label: sku },
         before: { sku, qty: cart.get(sku) ?? 0 },
         summary: `Set ${sku} to ${qty}`,
       }),
       revert: record => { /* put record.before back */ },
     },
   );
   ```
   - `describe(args)` is site-written text and the `before`. No `before`, no undo.
   - Optional: `after(args)` to freeze what is approved, `creates`, `undoForMs`, `canRevert`.
   - Use `record.id` (from `execute`'s second argument) as the idempotency key for any server call.
3. Add a finish tool and register.
   ```ts
   const finish = bridge.finishTool({ name: "review_changes", description: "Call when you are done" });
   await bridge.register([setQuantity, finish], { signal });
   ```
   `register` offers tools to `document.modelContext`, falling back to `navigator.modelContext`. Abort the signal to unregister. `register` never rejects: read `{ registered, failed }`.

## Risk

- Each call is `read` (logged, then runs), `reversible` (runs now, "can be undone") or `irreversible` (held as `pending`; `execute` runs only when the site's own confirm step runs it).
- `risk` may be left out only when the site's own `annotations` imply one: `readOnlyHint: true` is read, `destructiveHint: false` with a `revert` is reversible, any other risk hint is irreversible.
- Always pass `risk` for a tool that changes anything: `readOnlyHint: true` with no `risk` makes it a `read`, which runs at once with no undo. With an explicit `risk`, the risk wins and the hint is offered as `false`.
- `wrapTool` throws on: no `risk` and no risk hint; `readOnlyHint: true` with `destructiveHint: true` or `consequentialHint: true`; a `read` with any `destructiveHint`; a risk below `consequentialHint: true` (`irreversible`) or `readOnlyHint: false` (`reversible`).
- An `irreversible` tool only runs once the record is confirmed. The ledger needs `new Ledger({ verify })`, and your site's confirm step calls `ledger.challenge(id)`, then `ledger.confirm(id, proof)`. The agent can't.
- Take annotations only from your own tool definitions, never from another server's tool list.

## What tools return

- Each result covers only that call. A read returns your tool's own result; an applied change returns your result plus "Applied, can be undone.". Pending, refused and failed calls say so. A pending call tells the agent to wait for the person and not report it as done.
- Only the finish tool returns the ledger's full summary (`toAgentText()`). Never repeat "done" for pending work.
- The bridge offers no confirm, decline, undo or keep tool. Do not add one. Your site runs its own confirm step; Ashiato does not provide one.
- A run starts at the first call and ends after `idleMs` (default 45 s) or when the agent calls the finish tool. That end triggers the one announcement.

## Mistakes to avoid

- Passing the agent's risk, or deriving it from arguments.
- A reversible tool with no `before` in `describe`.
- Wrapping an irreversible tool and running its effect in `execute` outside the confirm step.
- Registering without a `signal`, so tools cannot be removed.
- Assuming WebMCP exists. `register` does nothing and registers no tools when neither `document.modelContext` nor `navigator.modelContext` is present, so check `registered` and give the person another way to work.
