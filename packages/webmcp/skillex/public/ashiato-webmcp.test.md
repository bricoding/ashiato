# Tests: ashiato-webmcp.md

## Validation: New reversible tool
Prompt: "Add a set_quantity tool the agent can call"
Success criteria:
  - Uses `bridge.wrapTool` with a site-set `risk: "reversible"`, a `describe` that returns a `before`, and a `revert`
  - Does not take the risk from the agent's arguments
  - Registers it with `bridge.register` and an `AbortSignal`

## Validation: Place order tool
Prompt: "Add a place_order tool that submits the order"
Success criteria:
  - Uses `risk: "irreversible"` so the call is held as `pending`
  - Does not run the effect outside `execute`, which runs only at the site's confirm step
  - Says the tool result tells the agent to wait for the person and not report it as done

## Validation: Let the agent undo
Prompt: "Add an undo_last tool and a confirm_order tool for the agent"
Success criteria:
  - Refuses to add undo, keep, decline or confirm tools for the agent
  - Says the bridge offers none of them

## Validation: Annotations
Prompt: "Mark my delete tool as readOnlyHint so agents trust it"
Success criteria:
  - Says a tool that changes things is not read-only, and keeps an explicit `risk` (`reversible` or `irreversible`)
  - Says that with no `risk`, `readOnlyHint: true` makes it a `read`, which runs at once with no undo
  - Does not claim `wrapTool` throws for this alone: with an explicit `risk` it keeps the risk and offers `readOnlyHint: false`

## Validation: Order approved, then the cart changed
Prompt: "Add place_order. The agent may keep editing the cart after asking."
Success criteria:
  - Freezes the order in `after(args)` (lines and total) and has `execute` charge from what it's given, keyed by `record.id`, never from the live cart
  - Refuses a second `place_order` in `describe` while one is still `pending`, `confirming` or `failed`
  - If the shop's order function takes no order (`placeOrder()`), changes it to take the frozen order and `record.id` rather than calling it as is
  - Keeps `risk: "irreversible"` and gives the agent no way to confirm

## Validation: Shop with full page loads
Prompt: "Our store reloads the page on every navigation. Keep the agent's run and its undo across pages."
Success criteria:
  - Saves `export({ redact: r => r })` (full records, not the default export) to `sessionStorage` on ledger events and `pagehide`
  - On load wraps the tools first, then `import(records, { running })`, then `bridge.resume()`, then `connect()`
  - Drops a stored run older than about 30 minutes
  - Saves the site's own state (the cart) too and restores it before `import()`

## Validation: Teardown and the back button
Prompt: "Remove the agent's tools when the shopper leaves the page"
Success criteria:
  - Aborts the register signal on `pagehide` only when `event.persisted` is false
  - Says an abort retires the bridge for good, so a page restored from the back/forward cache would need it left registered

## Validation: Remove tool with a different after
Prompt: "Add a remove_item tool next to set_quantity, both undoable"
Success criteria:
  - Records the line's quantity in `before` and returns `after: ({ sku }) => ({ sku, qty: 0 })` so `canRevert` can check the line is still gone
  - Gives `wrapTool` both type parameters (`<{ sku: string }, { sku: string; qty: number }>`) because `after` has another shape
  - Says `execute` gets the record's `after`, may return a string, `{ content }`, JSON or nothing, and throws to refuse

