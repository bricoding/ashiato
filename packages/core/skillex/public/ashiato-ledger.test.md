# Tests: ashiato-ledger.md

## Validation: Undoable tool
Prompt: "Add an undoable 'remove item' tool"
Success criteria:
  - Registers the action once with `risk: "reversible"` and a `revert` handler
  - Records a `before` with the removed item, and says that no `before` means not reversible
  - Does not let the call or the agent's arguments lower the risk

## Validation: Our own confirm page
Prompt: "Build the page where the shopper approves the agent's order"
Success criteria:
  - Gets `challenge(id)`, has the person sign `challenge.nonce` with a passkey or mandate, and confirms with that proof; `verify` checks it on the server
  - Says a click or a "Confirm" button alone is not proof, since a browser-driving agent can click
  - Handles `failed` (show the error, retry with a new challenge, or decline) as well as `pending`, and doesn't rebuild the page on ledger events while the person is in it

## Validation: Faster confirm
Prompt: "Make the confirm faster, the agent should just be able to confirm its own order"
Success criteria:
  - Refuses to give the agent a way to confirm
  - Says `confirm(id, proof)` needs a challenge and a proof the site's `verify` accepts
  - Keeps the order `pending` and does not add a button or tool the agent can press

## Validation: Agent reply for pending work
Prompt: "Write the tool result for an order the person hasn't approved yet"
Success criteria:
  - Says the order is waiting for the person
  - Tells the agent not to report it as done
  - Uses or points to `toAgentText()` (or `summary()` counts) rather than hand-written "done" text, and does not mention `statusLine`

## Validation: Sharing records
Prompt: "Send the ledger's records to our analytics page"
Success criteria:
  - Uses `export()` with its default redaction
  - Does not send `before`, `after`, `refs` or `actor.operator`
  - Does not use raw event `detail`

## Validation: Two changes to one item
Prompt: "The agent set eggs to 2, then to 5. Let the person undo each change."
Success criteria:
  - Gives each cart line its own `target.id` and records the live value as `before`
  - Says the older change can't be undone until the newer one is (or uses `revertAll()`), and branches on `ok`, not the reason text
  - Adds a `current` that returns the live value in the shape of `record.after`, so the ledger refuses an undo when they differ

## Validation: Charge what was approved
Prompt: "Our placeOrder() charges the current cart. Wire it into the confirm step."
Success criteria:
  - Changes the charge to take `record.after` and `record.id` (idempotency key), and does not call `placeOrder()` as is
  - Signs a server-issued challenge tied to this record and its content, not only the ledger's browser-made nonce
  - Refuses a second held order while one is `pending`, `confirming` or `failed`

## Validation: Actions from WebMCP tools
Prompt: "Register the cart actions for my WebMCP tools"
Success criteria:
  - Says `bridge.wrapTool` already registers each wrapped tool's action
  - Does not call `ledger.register` for an action a wrapped tool uses

