# @ashiato/webmcp

A thin WebMCP bridge for [Ashiato](https://github.com/bricoding/ashiato). The site declares its tools once, and every call an agent makes writes a change record: who did it, what changed, and how to undo it. Each result tells the agent what that call did, and a finish tool returns the ledger's full summary. `@ashiato/core` never imports this package.

Version 0.1.0. Usable and still moving. WebMCP itself is a draft, and few agents use it yet.

## Install

```sh
npm i @ashiato/core @ashiato/webmcp
```

## Example

```ts
import { Ledger } from "@ashiato/core";
import { webmcp } from "@ashiato/webmcp";

const cart = new Map<string, number>();
const setQty = (sku: string, qty: number) => (qty > 0 ? cart.set(sku, qty) : cart.delete(sku));

const ledger = new Ledger();
const bridge = webmcp(ledger, { actor: { kind: "agent", name: "Shopping agent", via: "webmcp" } });

const setQuantity = bridge.wrapTool<{ sku: string; qty: number }>(
  {
    name: "set_quantity",
    description: "Set how many of an item are in the cart",
    inputSchema: { type: "object", properties: { sku: { type: "string" }, qty: { type: "integer" } } },
    execute: ({ sku, qty }) => setQty(sku, qty),
  },
  {
    risk: "reversible", // the site decides, never the agent
    describe: ({ sku, qty }) => ({
      target: { id: `line-${sku}`, label: sku },
      before: { sku, qty: cart.get(sku) ?? 0 }, // no `before`, no undo
      summary: `Set ${sku} to ${qty}`,
    }),
    revert: record => {
      const before = record.before as { sku: string; qty: number };
      setQty(before.sku, before.qty);
    },
  },
);

const finish = bridge.finishTool({ name: "review_changes", description: "Call when you are done" });
await bridge.register([setQuantity, finish]);
```

To draw the records on the page, add [`@ashiato/elements`](https://github.com/bricoding/ashiato/tree/main/packages/elements). A tool registered with `risk: "irreversible"` and no `revert` is held as `pending` until the site's own confirm step runs it.

## Main names

- `webmcp(ledger, options)`: makes a bridge. `options` are `actor`, `intent` and `idleMs`.
- `bridge.wrapTool(def, options)`: registers the action on the ledger and returns a tool. The site sets `risk`, `describe`, `revert` and, optionally, `after`, `creates`, `undoForMs`, `current` and `canRevert`.
- `bridge.finishTool(def)`: a tool the agent calls when it is done. It ends the run and returns the summary.
- `bridge.register(tools, { signal })`: offers the tools to `document.modelContext`, falling back to `navigator.modelContext`. Abort the signal to unregister them.
- `bridge.resume()`: rejoins a run carried to a new page.
- The bridge offers no confirm, decline, undo or keep tool, so an agent can't use it to approve its own work.

## For AI coding agents

This package ships a skill for coding agents in `skillex/public/`: `ashiato-webmcp`: wrapping WebMCP tools. It's plain markdown any agent can read. Skillex is optional: with [Skillex](https://github.com/atheory-ai/skillex), set `"DependencyBoundary": "."` on a rule in `skillex.json` and run `skillex refresh`, and it serves it to your agent.

## More

- [Core API](https://github.com/bricoding/ashiato/blob/main/docs/API.md)
- [Repository](https://github.com/bricoding/ashiato)

MIT.

The rest of this page is detail for people changing the bridge.

## How calls behave

- **Risk is the site's.** `wrapTool` registers the action on the ledger once (action name = tool name unless `action` is given) with the site's `risk`, `creates` and `revert`, plus the optional undo limits `undoForMs`, `current` and `canRevert` (D48: past the time, when `current` (the live value, shaped like `after`) differs from `after`, or when `canRevert` refuses, the person's undo is refused with a reason). A reversible tool with neither `current` nor `canRevert` logs a console warning once, since an undo could overwrite the person's later edits. The agent's arguments never set or lower it. Without `risk`, the site's own annotations set it (see the annotation check below).
- **Results carry only their own line** (D32). They don't repeat the ledger's summary; the finish tool returns the full `toAgentText()` once. Every pending, refused or failed call still says so in its own line.
- **Reads** are recorded (`done`), then the bridge runs `execute` and returns its result ("Read. Nothing was changed." if it has none).
- **Reversible** calls run `execute` as the ledger's `apply`; the site's text comes first, then "Applied, can be undone."
- **`structuredContent`:** on those two paths (a read, an applied change) the site's own `structuredContent` comes back unchanged beside the text. A tool with an `outputSchema` must return one under MCP, and some hosts give the model only that. A refused, failed or pending call never carries one.
- **Irreversible** calls are held as `pending`. `execute` runs only when the person confirms, with the record's `after`. The agent reads "Waiting for the person to confirm on the site. Do not report this as done."
- **`execute(after, options)`**: `options` is WebMCP's (`{ signal }`; none at confirm) plus `record`, a copy of the change record, on every path. Use `record.id` as the idempotency key and to tie a server call to the person's verified approval (grocery's `/api/order` does). `execute` is awaited inside the ledger's `apply`, so a rejected or timed-out call at confirm leaves the record `failed`, never `confirmed`.
- **`after(args)`** (optional, site-written) sets the record's `after`; the default is the call's arguments. `execute` always gets the record's `after`. Use it to freeze what the person approves: grocery's `place_order` stores `{ delivery, lines, total }` from the cart at call time, so agent edits after the order is pending don't slip into what the passkey covers. Fields it sets are the site's, whatever the agent passed. A throw is `isError` and records nothing.
- A `describe` throw or a refused `record()` returns `isError` with "Nothing was changed."
- **Runs:** calls join a run the site started. Otherwise the first call starts one, and it ends after `idleMs` without calls, or at once when the agent calls the finish tool. That end triggers the one announcement. On a site whose pages load in full, carry the run to the next page with the ledger's `import(records, { running: true })`, then call `bridge.resume()`: the next call joins the same run, and the idle timer starts at once.
- The bridge offers no confirm, decline, undo or keep tool.
- `register` never rejects. It resolves to `{ registered, failed }`; a rejection other than `AbortError` (say, a duplicate tool name) is listed in `failed` and logged with `console.warn`.
- Aborting the register `signal` retires the bridge: a tool an agent still holds returns `isError` ("This tool is no longer offered on this page. Nothing was changed.") and calls nothing.
- The finish tool waits for calls still in flight, so no record lands after the run's announcement.
- A reversible tool may return `isError` without throwing; the ledger has applied the change by then, so the agent reads "The change was applied anyway; the person can undo it." A read whose `execute` throws returns "The read failed."
- The active target a call set is cleared after it only if nothing (another call, or the site) set it since.


## Known coupling

The site's text from a reversible `execute` reaches the agent because `Ledger.record()` calls the handler's `apply` synchronously, before its first `await`: the bridge sets the current call just before `record()` and reads it in `apply`. That ordering is how the core works today, not frozen API. If the core ever defers `apply`, the change is still recorded and applied, but the site's text is lost; the test "per-call results carry only their own line…" in `test/bridge.test.ts` fails when that happens.


## Annotation check (2026-11-26)

Read before D53 (plan `2026-11-26-out-of-sight-agents.md`, steps A and I):

- MCP: [Schema reference, 2026-07-28, `ToolAnnotations`](https://modelcontextprotocol.io/specification/2026-07-28/schema#toolannotations) (the newest released version; 2025-11-25's [Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) page says the same about trust). `readOnlyHint` (default false: "does not modify its environment"); `destructiveHint` (default **true**; false means "only additive updates"; meaningful only when `readOnlyHint` is false); `idempotentHint` (default false; same condition); `openWorldHint` (default true); `title`. All are hints, "not guaranteed to provide a faithful description", and clients "should never make tool use decisions" on annotations from untrusted servers (2025-11-25: "MUST consider tool annotations to be untrusted unless they come from trusted servers").
- WebMCP: [Draft Community Group Report, 24 November 2026](https://webmachinelearning.github.io/webmcp/). `ToolAnnotations` is still `readOnlyHint`, `untrustedContentHint`, `consequentialHint` (significant, real-world or irreversible actions, e.g. booking a flight or moving money) and `debugging`, all booleans defaulting to false. It has no `destructiveHint`.

Nothing contradicts D53. How the bridge uses them:

- **In.** `risk` is optional when the site's own `annotations` imply one: `readOnlyHint: true` → `read`; `destructiveHint: false` with a `revert` → `reversible`; any other `readOnlyHint`, `destructiveHint` or `consequentialHint` → `irreversible`. Neither `risk` nor one of those three: `wrapTool` throws, as before.
- **The site's `risk` wins**, but one that would lower the annotations throws at `wrapTool`. `consequentialHint: true` sets an irreversible floor. `readOnlyHint: false` or any `destructiveHint` sets a reversible floor, so a `read` with either throws (MCP gives `destructiveHint` meaning only for tools that change things). `destructiveHint: true` alone makes a tool with no `risk` irreversible, but under an explicit `risk` it is only that reversible floor. `readOnlyHint: true` beside `destructiveHint: true` or `consequentialHint: true` also throws. MCP's destructive means "not only additive", not "can't be undone", so a `reversible` tool with a site `revert` may say `destructiveHint: true`.
- **Only the site's own definitions.** The bridge reads the `annotations` of the `ToolDef` the site passes to `wrapTool`. It has no path that reads another server's `tools/list`.
- **Out.** Reads always say `readOnlyHint: true`; irreversible tools always say `consequentialHint: true` and `destructiveHint: true`; no non-read tool says `readOnlyHint: true`; the site's other hints pass through. Reversible tools add no hint of their own, so over MCP they get MCP's default `destructiveHint: true` unless the site writes `destructiveHint: false`. `examples/mcp-server` passes these through with MCP's names only (WebMCP's `consequentialHint` has no MCP counterpart). A host's own prompt before a tool it reads as destructive is outside Ashiato's risk policy. Grocery's `add_to_cart` says `destructiveHint: false`, since it only adds a new line; `substitute_item` and `set_quantity` keep the default.

### Changes (2026-11-26, D53)

- Irreversible tools now always carry `consequentialHint: true` and `destructiveHint: true`, even when the site's annotations set either to `false`. Before, the site's annotations won.
- A read whose site annotations say `readOnlyHint: false` (or set `destructiveHint`) now throws at `wrapTool`. Before, the site's `readOnlyHint: false` was passed through on a read.
- `risk` is optional when the site's annotations imply one.

## WebMCP spec check (2026-11-22)

Read before writing the adapter (plan WP6, step A):

- Spec: [WebMCP, Draft Community Group Report, 19 November 2026](https://webmachinelearning.github.io/webmcp/)
- Chrome: [Imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api) (last updated 2026-11-20)
- Chrome origin trial: [Intent to Experiment: WebMCP](https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8/m/OJxuQRP3AAAJ) (desktop, Chrome 149 to 156) and the [usage-limit extension thread](https://groups.google.com/a/chromium.org/g/blink-dev/c/lkdLdy5VPoA/m/i7z0TIoUCQAJ)

What they say:

- **Where:** `document.modelContext` (`[SecureContext]`). Neither source mentions `navigator.modelContext` any more; the bridge still falls back to it for older builds and polyfills (decision 8).
- **`registerTool(tool, { signal, exposedTo })`** returns `Promise<undefined>`. There is no unregister handle and no `unregisterTool()`: aborting `signal` unregisters. Since Chrome 153, unregistering does not cancel calls already running. The bridge also calls a returned handle's `unregister()` or `unregisterTool(name)` if an older implementation offers them.
- **Tool:** `name`, `description` (required), `title`, `inputSchema`, `outputSchema` (Chrome 159+), `execute`, `annotations` (`readOnlyHint`, `consequentialHint`, `untrustedContentHint`, `debugging`; all booleans, default false).
- **`execute(input, options)`:** `options` is `{ signal }`, not a `client` object as the plan (D9) assumed. The bridge passes the second argument through to the site's `execute` unchanged, typed loosely, and passes nothing at confirm time (no agent call is in progress then).
- **Result:** any JSON-serializable value; `executeTool()` hands the agent its JSON string. The spec does not prescribe MCP's `CallToolResult`. The bridge still returns `{ content: [{ type: "text", text }], isError? }`, which is JSON-serializable, readable as JSON text, and the shape the MCP App server (WP9) reuses.

Differences from the plan, handled in the adapter only: the second `execute` argument is `{ signal }`; the bridge sets `annotations.readOnlyHint` for reads and `annotations.consequentialHint` for irreversible tools unless the site sets them (since 2026-11-26 irreversible tools always carry `consequentialHint` and `destructiveHint`; see the annotation check below).

## Manual check with a real agent

Not done yet (2026-11-22): no WebMCP-capable browser agent was available to run against the grocery example. To do: open `pnpm --dir examples/grocery dev` in Chrome with the WebMCP origin trial or flag on, let a browser agent call the tools, and record the date, Chrome version and result here.
