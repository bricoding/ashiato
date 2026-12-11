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
