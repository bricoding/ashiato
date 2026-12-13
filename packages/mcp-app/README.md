# @ashiato/mcp-app

The Ashiato review panel as an MCP App: one self-contained HTML file served as `ui://ashiato/review` (`text/html;profile=mcp-app`). Inside it, `ashi-review` (`surface="harness"`) reads an `McpReviewSource` fed by the host's tool results. Undo and Undo all go back to the server through app-only tools. Keep happens only on the site. Confirm never happens here: pending items link to the site's own confirm page (`confirmHref` may hold `{id}`, which `ashi-review` fills per row with that order's own id). The sample server is `examples/mcp-server`.

## Spec check (2026-11-25, step A of WP9b)

Checked before coding, against the published packages and specs:

- **MCP Apps spec**: the latest dated version is [2026-01-26](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) (there is also a [draft](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx), the same on every point below).
  - A tool links to its view with `_meta.ui.resourceUri` (the flat `_meta["ui/resourceUri"]` is deprecated).
  - `_meta.ui.visibility` is `["model", "app"]` by default. Hosts leave tools without `"model"` out of the agent's tool list, and reject a view's `tools/call` to a tool without `"app"`. The server does not filter.
  - MIME type `text/html;profile=mcp-app`.
  - With no `_meta.ui.csp`, the host must use `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'`. So everything is inlined.
  - The host hands the view the full `CallToolResult` in `ui/notifications/tool-result`: `content`, `structuredContent` ("not added to model context") and `_meta` ("not intended for model context"). The spec doesn't say how a host enforces either.
  - Handshake: `ui/initialize`, then `ui/notifications/initialized`. Links go out through `ui/open-link`. Teardown is `ui/resource-teardown`.
  - **There is no visibility notification** in either version. "Refresh when the panel becomes visible again" (D35) uses the frame's own `visibilitychange`.
- **Hosts and `_meta`**: still as the plan says. ChatGPT ([report](https://community.openai.com/t/chatgpt-mcp-apps-bridge-drops-custom-meta-from-tool-results-in-ui-notifications-tool-result/1378047), [second report](https://community.openai.com/t/bug-report-chatgpt-strips-meta-from-tool-results-and-breaks-mcp-apps-viewuuid-state-persistence-pattern/1375980)) and Cursor ([staff-confirmed](https://forum.cursor.com/t/mcp-apps-cursor-strips-meta-from-ui-notifications-tool-result-before-forwarding-to-the-widget/158703)) drop custom `_meta` before the view. The same reports say Claude Desktop and VS Code forward it. No fix was found. So the read-only fallback (D34) is the normal path in those hosts.
- **ext-apps SDK**: [`@modelcontextprotocol/ext-apps`](https://www.npmjs.com/package/@modelcontextprotocol/ext-apps) 2.0.4 ([API docs](https://apps.extensions.modelcontextprotocol.io/api/)). Its peers are the MCP TypeScript SDK v2 packages.
  - View: `App` (`connect(transport)`, `ontoolresult`, `callServerTool`, `openLink`, `onteardown`) and `PostMessageTransport(window.parent, window.parent)`.
  - Host side: **`AppBridge`** from `@modelcontextprotocol/ext-apps/app-bridge` (`sendToolResult`, `oncalltool`, `onopenlink`, `oninitialized`), so the fake host uses the SDK's bridge, not a hand-written one (D37).
  - Server helpers: `registerAppTool` and `registerAppResource` from `/server`. The sample server sets the same `_meta.ui` itself through the SDK's `registerTool`/`registerResource`.
- **MCP TypeScript SDK**: v2, now split into packages. [`@modelcontextprotocol/server`](https://www.npmjs.com/package/@modelcontextprotocol/server) 2.4.0 implements the [2026-07-28 MCP spec](https://modelcontextprotocol.io/specification/2026-07-28) ([docs](https://ts.sdk.modelcontextprotocol.io/v2/)).
  - Streamable HTTP is `createMcpHandler(factory, opts)`: a Fetch-style `{ fetch(request, { authInfo }) }`. It is stateless, with one `McpServer` per request from the factory, and serves 2025-era clients through a stateless fallback.
  - `authInfo` is pass-through: the SDK never reads the `Authorization` header itself, so the sample server checks its bearer token and passes `authInfo` in.
  - `McpServer.registerTool(name, { inputSchema: z.object(…), _meta }, cb)` and `registerResource(name, uri, { mimeType }, cb)`. Tool callbacks get `ctx.http.authInfo`.
  - The client is [`@modelcontextprotocol/client`](https://www.npmjs.com/package/@modelcontextprotocol/client) 2.4.0 (`Client`, `StreamableHTTPClientTransport`), used by the tests.

Nothing here differs from D34–D35, apart from the visibility point above.

**Re-checked 2026-11-26 (step A of the out-of-sight plan, for D52)** against the [2026-01-26 spec](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) (still the only dated version) and the [draft](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx): `content` is the text for model context and text-only hosts, `structuredContent` is for the UI and "not added to model context", `_meta` is not for model context; tools "MUST return meaningful content array even when UI is available". Neither version says anything about several text items or about host-drawn status text, so `structuredContent.ashiato.status` plus a text line at the end of the finish tool's result is our own convention, asked of hosts in the protocol, not a spec feature. The draft adds `sampling`, `updateModelContext` and `downloadFile`, none of which touch this.

## What it is

```ts
// Server (Node): the panel's HTML, with the site's URLs and name written in.
import { reviewHtml, REVIEW_URI, REVIEW_MIME } from "@ashiato/mcp-app/build";
const html = await reviewHtml({ siteName: "Fresh Market", confirmHref: "https://shop.example/cart#gate", reviewHref: "https://shop.example/cart" });
```

- `protocol.ts`: what the server and the view agree on.
  - `REVIEW_URI` and `REVIEW_MIME`.
  - `APP_TOOLS`: `review_state`, `undo_change` and `undo_all`. No keep tool.
  - `CAPABILITY_META` (`_meta["ashiato/capability"]`, the token), and the `ReviewView` in `structuredContent.ashiato`.
  - `reviewView(ledger)`: the server's view (default `export()`, `summary()`, `batch`, `protocol: "0.1"` as `PROTOCOL_VERSION`). `test/protocol.test.ts` validates it against the protocol's view schema (`protocol/snapshot.schema.json#/$defs/view`, `docs/PROTOCOL.md`).
  - `ReviewView.status`, the status line for the person (D52; `statusLine()` and `StatusText` from `status.ts`, site-worded), and `statusOf(result)` to read it. It is optional: `viewOf` accepts an older server's view without it and drops one that isn't text. The host draws it under the reply; the panel doesn't (it has `ashi-review`'s own summary).
- `proxy.ts`: `McpReviewSource`, a `LedgerSource` for the view.
  - Its mirror comes from `structuredContent`. `revert` and `revertAll` call the app-only tools with the token. The mirror is updated and `change` fires before the action resolves.
  - `keep`, `challenge`, `confirm` and `decline` always refuse, with no call.
  - A reply marked `structuredContent.capability: "refused"` (a server restart, clock skew) drops the token: read-only, and `stale` is true.
  - Without a token current for the batch on view, it is read-only (`writable` false, a `mode` event on each switch) and calls nothing.
  - `wireView` hydrates it from tool results and re-reads `review_state` on mount (with a valid token), on the first tool result and on `visibilitychange`. It sets `ashi-review`'s `actions="undo"` (no Keep) while the source is writable and `actions="none"` otherwise, and the link then adds "This may be out of date" when a token lapsed.
- `view.ts`: the bundle's entry. Links go out through the host's `openLink`, never by navigating the frame. It has no live region and no `ashi-announcer`: the host's chat speaks the tool text.
- `build.ts`: `reviewHtml(config)` builds `view.ts` with Vite once per process and inlines it and the token defaults into one HTML file (about 280 kB, mostly the SDK and zod).

## Security notes

- `structuredContent` assumes the model can read it: default `export()` records, `summary()`, `batch`, the status line, and never the token.
- The token comes only in `_meta`. The view sends it back as a tool argument. It is opaque: the server holds its scope (person, batch, actions, expiry) and enforces it on every call (see `examples/mcp-server`).
- A host that drops `_meta`, or an expired token, gives a read-only panel with a "Review and undo on <site>" link. It never shows a control that would fail.
- Remaining risk: every agent-tool result carries the token, so any MCP client holding the bearer token can call the app-only tools, not only this panel. Whoever holds the MCP bearer token can undo within the token's batch, and that undo is recorded as the person's. Hence undo only: it is reversible, keep stays on the site, and confirm never happens here.

Tests: `pnpm test` (Node: the proxy and the single-file build).
