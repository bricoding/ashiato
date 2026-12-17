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

   const bridge = webmcp(ledger, {
     actor: { kind: "agent", name: "Shopping agent", via: "webmcp" },
     intent: "Shopping for you", // the run's heading in ashi-review; default "Agent session"
   });
   ```
2. Wrap each tool. The site sets `risk`. The agent's arguments never do.
   ```ts
   const setQuantity = bridge.wrapTool<{ sku: string; qty: number }>(
     { name: "set_quantity", description: "...", inputSchema: {...}, execute: ({ sku, qty }) => setQty(sku, qty) },
     {
       risk: "reversible",
       describe: ({ sku, qty }) => {
         const product = catalog.get(sku);
         if (!product) throw new Error(`No product ${sku}`);
         if (!Number.isInteger(qty) || qty < 0) throw new Error("qty must be a whole number, 0 or more");
         const line = cart.get(sku); // the cart line, or undefined
         return {
           target: { id: `line-${sku}`, label: product.name }, // a name the person knows, not an id
           before: { sku, qty: line?.qty ?? 0 },               // the value, not the whole line
           summary: `Set ${product.name} to ${qty}`,
         };
       },
       // `before` and `after` are `unknown` on a record: read them as the shape you recorded.
       revert: record => {
         const { sku, qty } = record.before as { sku: string; qty: number };
         setQty(sku, qty);
       },
       // Someone else may have changed the line since: the live value, shaped like `after`.
       // The ledger refuses the undo when it differs, so a stale value is never put back.
       current: record => {
         const { sku } = record.after as { sku: string; qty: number };
         return { sku, qty: cart.get(sku)?.qty ?? 0 };
       },
     },
   );
   ```
   - `describe(args)` is site-written text and the `before`. No `before`, no undo. It also validates: if it throws, the agent gets the message and nothing is recorded.
   - For an irreversible tool, `describe` can return `expiresAt` so an unanswered request does not wait forever.
   - Optional: `after(args)` to freeze what is approved, `creates`, `undoForMs`, `canRevert`. A reversible tool with neither `current` nor `canRevert` logs a console warning: an undo could overwrite the person's later edits.
   - `execute` gets the record's `after`: the call's arguments, or what `after(args)` returned. It can return a string, `{ content: [{ type: "text", text }] }`, any JSON value or nothing. For a reversible tool the agent gets that plus "Applied, can be undone.". A throw refuses the call and nothing is stored.
   - `wrapTool<A, F>`: `A` is the agent's arguments, which `describe` and `after` get. `F` is what `after` returns and `execute` gets; it defaults to `A`. Give both when `after` returns another shape, as for a remove tool whose record keeps the line's quantity:
     ```ts
     const removeItem = bridge.wrapTool<{ sku: string }, { sku: string; qty: number }>(
       { name: "remove_item", description: "...", inputSchema: {...}, execute: ({ sku }) => setQty(sku, 0) },
       {
         risk: "reversible",
         describe: ({ sku }) => {
           const product = catalog.get(sku);
           const line = cart.get(sku);
           if (!product || !line) throw new Error(`${sku} is not in the cart`);
           return { target: { id: `line-${sku}`, label: product.name }, before: { sku, qty: line.qty }, summary: `Remove ${product.name}` };
         },
         after: ({ sku }) => ({ sku, qty: 0 }), // so `current` can check the line is still gone
         revert, // shared with set_quantity: puts `before` back
         current: ({ sku }) => ({ sku, qty: cart.get(sku)?.qty ?? 0 }),
       },
     );
     ```
   - Use `record.id` (from `execute`'s second argument) as the idempotency key for any server call.
3. Add a finish tool and register.
   ```ts
   const finish = bridge.finishTool({ name: "review_changes", description: "Call when you are done" });
   const ctrl = new AbortController();
   await bridge.register([setQuantity, finish], { signal: ctrl.signal });
   ```
   `register` offers tools to `document.modelContext`, falling back to `navigator.modelContext`. `ctrl.abort()` unregisters them. `register` never rejects: read `{ registered, failed }`.
   Keep `ctrl` and call `ctrl.abort()` on teardown, or the agent keeps calling tools of a page that's gone. An abort retires the bridge for good: its tools refuse every later call.
   - A page leaving: abort only when it won't come back. A page kept in the back/forward cache (`event.persisted`) returns with the same bridge, so leave it registered:
     ```ts
     addEventListener("pagehide", e => { if (!e.persisted) ctrl.abort(); });
     ```
   - A framework: register once at module level, not in a component effect (React's StrictMode runs effects twice, and the second run would find the bridge retired). Abort from the app's own teardown.

## Risk

- Each call is `read` (logged, then runs), `reversible` (runs now, "can be undone") or `irreversible` (held as `pending`; `execute` runs only when the site's own confirm step runs it).
- `risk` may be left out only when the site's own `annotations` imply one: `readOnlyHint: true` is read, `destructiveHint: false` with a `revert` (and no `consequentialHint: true`) is reversible, any other risk hint is irreversible.
- Always pass `risk` for a tool that changes anything: `readOnlyHint: true` with no `risk` makes it a `read`, which runs at once with no undo. With an explicit `risk`, the risk wins and the hint is offered as `false`.
- `wrapTool` throws on: a tool name already wrapped; no `risk` and no risk hint; `readOnlyHint: true` with `destructiveHint: true` or `consequentialHint: true`; a `read` with any `destructiveHint`; a risk below `consequentialHint: true` (`irreversible`) or `readOnlyHint: false` (`reversible`).
- An `irreversible` tool only runs once the record is confirmed. The ledger needs `new Ledger({ verify })`, and your site's confirm step calls `ledger.challenge(id)`, then `ledger.confirm(id, proof)`. The agent can't.
- Take annotations only from your own tool definitions, never from another server's tool list.

## Irreversible tools

- The person approves the record's `after`, and `execute` gets that `after` at confirm. If the call's arguments don't say everything (an order tool with no arguments), add `after(args)` that freezes what will happen: the cart lines and the total now. `execute` must use what it's given, never read the live cart.
  ```ts
  after: () => ({ lines: cart.lines(), total: cart.total() }),
  execute: (order, { record }) => chargeOnServer(order, { idempotencyKey: record.id }),
  ```
  If your existing order function takes no arguments and reads the live cart (`placeOrder()`), change it to take the order and the key. Calling it as is charges whatever the cart holds at confirm, not what the person approved. Afterwards, remove only the lines in `order` from the cart: the agent may have added others since.
- Refuse a second call while one is still waiting, so the person can't approve two charges. `describe` runs per call and a throw refuses it:
  ```ts
  describe: () => {
    const waiting = ledger.current().some(r => r.action === "place_order" && ["pending", "confirming", "failed"].includes(r.status));
    if (waiting) throw new Error("An order is already waiting for the person. Do not place another.");
    return { target: { id: "order", label: "Your order" }, summary: `Place order, ${cart.totalText()}` };
  },
  ```
- Your confirm step: see "Building your confirm step" in the ledger skill.

## A run across full page loads

If every page change is a full page load (Shopify and other multi-page sites), the ledger is lost with the page. Carry the run in `sessionStorage`:

1. Save `ledger.export({ redact: r => r })` (full records: the default `export()` drops `before`, and `import()` refuses a reversible record without one) with the time and `ledger.batch?.running`, on the ledger's `change`, `batchstart`, `batchend` and `human` events and on `pagehide`.
2. On load: make the ledger and wrap every tool first (that registers the actions), then `ledger.import(records, { running })`, then `bridge.resume()` if it was running, then `connect()` and `register()`.
3. Drop a stored run older than about 30 minutes: it's the past, not the run the person is in.
4. `export()` holds the latest run plus anything from earlier runs still waiting for the person. Earlier runs' applied changes are not carried, so they can't be undone on the next page.
5. Save your site's own state too (the cart), and restore it before `import()`: `revert`, `current` and `canRevert` read it.

## What tools return

- Each result covers only that call. A read returns your tool's own result; an applied change returns your result plus "Applied, can be undone.". Pending, refused and failed calls say so. A pending call tells the agent to wait for the person and not report it as done.
- Only the finish tool returns the ledger's full summary (`toAgentText()`). Never repeat "done" for pending work.
- The bridge offers no confirm, decline, undo or keep tool. Do not add one. Your site runs its own confirm step; Ashiato does not provide one.
- A run the bridge starts begins at the first call and ends after `idleMs` (default 45 s) or when the agent calls the finish tool. With `@ashiato/elements`, `ashi-announcer` then speaks one summary. The bridge never ends a run the site started.

## Mistakes to avoid

- Passing the agent's risk, or deriving it from arguments.
- A reversible tool with no `before` in `describe`.
- Wrapping an irreversible tool and running its effect in `execute` outside the confirm step.
- Registering without a `signal`, so tools cannot be removed.
- Assuming WebMCP exists. `register` does nothing and registers no tools when neither `document.modelContext` nor `navigator.modelContext` is present, so check `registered` and give the person another way to work.
