# @ashiato/example-shared

Private. What the React and Vue examples share, so they run the same grocery story:

- `./site` (`src/site.ts`): the catalog, the site-written text, the passkey calls to the grocery example's server, and `startSite(store)`, which makes the ledger, puts grocery's tools on the WebMCP bridge and calls `connect()` once. Each framework owns its cart and passes it in as grocery's `Store`.
- An undo or Undo all declines the run's pending order, and so does any later cart change by the agent (D45, B, 2026-11-25 and 2026-12-02): `startSite` uses `declineOrderOnUndo` and `orderCancelledBySite` from `@ashiato/example-grocery/order-guard`, as grocery and the MCP server do, so the announcer and `ashi-confirm` say the order was cancelled because the cart changed and the agent's next tool result says to prepare it again.
- `./spec` (`test/framework.ts`): the Playwright tests both examples run (`frameworkSpecs("React")`): `@ashiato/verify`, the passkey gate, and framework re-renders around `ashi-mark`.

## Follow-up: drift from the grocery example

`examples/grocery/src/main.ts` holds its own copy of this site code, which this package can't import (WP10 doesn't touch grocery's `main.ts`). Known differences:

- Grocery's bridge sets `idleMs` from `?agentIdleMs` for its tests; here the bridge uses the default (45 s) and tests end runs with `review_cart_changes`.
- Grocery's confirm summary says "delivered Saturday 9–11am to your saved address"; here it drops "to your saved address".
- Grocery's announcer line for a partial Undo all names the record that could not be undone; here it doesn't.

A later slice could move grocery onto this package, or both onto a shared one.
