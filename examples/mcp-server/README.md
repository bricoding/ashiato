# Sample MCP server (WP9b)

An MCP agent shops at "Fresh Market" through this server. Its changes land in the server's ledger for that person. The review panel (`@ashiato/mcp-app`) renders inside the MCP host, and undo there round-trips to the site page, whose marks clear. Pending orders link to the site's confirm page for that order (`/confirm/<id>`), where the person confirms with a passkey against the same ledger, on any device. The spec check behind it is in `packages/mcp-app/README.md`.

```sh
pnpm --dir examples/mcp-server start   # http://localhost:4311, MCP at /mcp
```

The terminal prints the MCP bearer token, a one-time sign-in code and a one-time passkey enrolment code. `ASHIATO_MCP_TOKEN`, `ASHIATO_MCP_SIGNIN_CODE` and `ASHIATO_MCP_ENROL_CODE` fix them (the tests do). `ASHIATO_MCP_PORT` sets the port (default 4311) and `ASHIATO_MCP_IDLE_MS` the run's idle end (default 45 s).

## In Claude Desktop (stdio)

Claude Desktop starts local MCP servers as programs that speak over stdin and stdout. `bin/stdio.ts` is that program: it passes every message, unchanged, to the running server's `/mcp` with the bearer token (`src/stdio-bridge.ts`, on the official MCP SDK; nothing else to install). Start the server with a fixed token, then add this to `claude_desktop_config.json` (absolute paths; `which node` gives the first) and restart Claude Desktop:

```json
{
  "mcpServers": {
    "ashiato-demo": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/examples/mcp-server/bin/stdio.ts"],
      "env": { "ASHIATO_MCP_TOKEN": "<the token the server was started with>" }
    }
  }
}
```

`ASHIATO_MCP_URL` (or `ASHIATO_MCP_PORT`) points it at another server. Errors go to stderr (Claude Desktop's MCP log); a request the server refuses is answered with the error, so the host never waits.

## Baseline: the same shop without Ashiato

`ASHIATO_MCP_BASELINE=1 pnpm --dir examples/mcp-server start` serves the agent tools the way a typical shop MCP server would, to compare the experience in a host. The start log says `Mode: BASELINE`. The tool names, inputs and annotations are the same; `src/baseline.ts` does the rest:

- Changes go straight to the cart. Nothing is recorded for the person, and no review panel resource, `_meta.ui`, `structuredContent`, status line, capability token or app-only tool exists.
- `place_order` places the order at once (no passkey, no pending state) and says "Order placed at Fresh Market".
- `review_cart_changes` stays, as a plain "what is in the cart" read. It keeps the tool list identical in both modes, so the same prompt works; a real shop would call it `view_cart`.
- The site page, sign-in and history routes still run but see nothing of the agent's work.

In both modes the tool text gives the model the store name, each cart line with quantity and unit price, the total, and, for an unknown product id, the valid ids (`src/cart-text.ts`).

## One process

`src/app.ts` is a Fetch-style handler. `vite.config.ts` mounts it in front of Vite, which serves the site page (`index.html`, `page/`).

| Path | Who | Gate |
| --- | --- | --- |
| `/mcp` | The agent (MCP over Streamable HTTP, SDK v2 `createMcpHandler`, stateless) | The person's MCP bearer token only. Cookies are never read. A foreign `Origin` is refused. |
| `/signin` | The person's page | The one-time code printed in the terminal. Issues an HttpOnly, `SameSite=Strict` cookie. |
| `/api/session`, `/api/cart`, `/api/passkey/*` | The person's page | The cookie, same-origin fetch metadata or `Origin`. Enrolment also needs the enrolment code and no run going. |
| `/confirm/<id>` | Any device the person opens the link on | Nobody: the same page for every id (`confirm.html`), with no record content. It asks for the sign-in, then reads the person's own ledger. `no-store`, `no-referrer`. An `Authorization` header is refused. Needs `AppOptions.confirmPage`; the dev server supplies it. |
| `POST /api/confirm/<id>/send` | The confirm page's "Send to my phone" | The cookie, same-origin fetch metadata. Never the bearer token or a capability. |
| `/ashiato/*` | The person's page (`remoteLedger`) | `@ashiato/remote` with `authorize` = the cookie. The page may see a pending order's `after`. |

Every person route refuses a request with an `Authorization` header, so an agent with its token reaches none of them. In the demo there is one person, "Shopper", with two credentials, the bearer token and the cookie, that map to the same ledger. Tests run two people to show the ledgers stay apart.

## Tools

- **Agent tools** (model-only; only the finish tool, `review_cart_changes`, shows `ui://ashiato/review`, so a host draws one panel per run): the grocery tools from `examples/grocery/src/tools.ts` on the `@ashiato/webmcp` bridge, server-side. These are `get_order_history`, `add_to_cart`, `substitute_item`, `set_quantity`, `place_order` (held pending) and `review_cart_changes` (the finish tool).
  - A run starts on the first call and ends after idle or the finish tool.
  - Each result carries the panel's view in `structuredContent.ashiato` (default `export()`, `summary()`, `batch` and `status`), and a capability token in `_meta["ashiato/capability"]`.
  - **The status line (D52).** `status` is `statusLine(summary, siteStatusText(siteName))` from `@ashiato/core`, in the site's words ("1 order is waiting for you to confirm on Fresh Market. It is not done."). Every agent-tool result carries it there; as text it ends only the finish tool's result (`review_cart_changes`), so the other calls' text stays their own line (D32) and a host without UI hears it once per run. A host draws it under the agent's reply as its own UI, so a wrong "done" from the model is contradicted on screen.
- **App-only tools** (`_meta.ui.visibility: ["app"]`): `review_state`, `undo_change` and `undo_all`. There is no keep tool: keep happens only on the site page.
  - Each needs a token. A token is opaque, and the server holds its scope: the person, one batch, the allowed actions and five minutes.
  - `undo_change` refuses records of any other batch. `undo_all` is forced to the token's batch.
  - Their results carry no token. A refused token is marked `structuredContent.capability: "refused"`.
  - **Risk:** every agent-tool result carries the token in `_meta`, so any MCP client with the bearer token can call these, not only the host's panel. Whoever holds the MCP bearer token can undo within the token's batch, and that undo is recorded as the person's.
- **An undo or a later cart change cancels the waiting order (D45).** After the person's undo or Undo all, or any later reversible cart change by the agent (any run), the server declines the waiting order(s) (`declineOrderOnUndo` from `examples/grocery/src/order-guard.ts`), and the agent's next tool result says to prepare it again.
- There is no confirm, decline or challenge tool.

## Confirm anywhere (D50)

- **The page.** `/confirm/<id>` is `confirm.html` + `page/confirm.ts`: `ashi-confirm record="<id>"` on `/ashiato`. The link holds no token or capability, and a GET changes nothing. An unknown id and another person's id show the element's text-only "nothing to confirm" state; a decided or expired order still in the ledger's view shows its outcome as text; none has an action (an empty ledger leaves the element hidden, so the page says the same words itself). A page that couldn't load (session, `/ashiato` connection or sign-in) says so in text and never says there is nothing to confirm. It works after the run ended, with no run tab open: the server ledger keeps the order until it is decided or expires. Only the person's own page sees a pending order's frozen `after` (the same `redact` as the main page). A person with no passkey is told to create one on the shop page first. The page focuses its title on load and passes `verifyRun`'s no-run mode (`e2e/mcp-confirm.spec.ts`).
- **Links.** URLs are built from the configured `origin` and a record id (`confirmUrl` in `src/mcp.ts`), never a request header or agent text; ids must match `[\w-]{1,100}`. The panel's `confirmHref` is `<origin>/confirm/{id}`; `ashi-review` fills `{id}` per row, so every waiting order links to its own page. The status line ends with `Confirm the order here: <link>` for the **oldest waiting order** (`Confirm the first order here:` when several wait); `viewOf` builds the sentences and that last sentence apart, and `replyCheck` is given the sentences. It reaches the model as text only in the finish tool's result (D32); other calls' text carries no link.
- **Send to my phone.** `POST /api/confirm/<id>/send`, on the cookie page only. The panel's capability stays undo-only: adding send there would let anyone holding the MCP bearer token trigger messages, so the panel links to the page and the page offers the button. The message goes to `AppOptions.phone` (a fake in the sample: printed in the terminal, and appended to `ASHIATO_MCP_PHONE_FILE` when set), addressed to `PersonConfig.phone`, never to anything in the request. Its text is the site's words and the order's amount, with the link. Allowed for a pending, unexpired order of that person only, once per run, and `sendsPerHour` (default 3) per person across runs. Both limits are reserved before the send, so two requests at once can't both pass (the second hears "A link is already being sent, or was sent, for this run."), and a send that throws gives them back. A send that takes longer than `phoneTimeoutMs` (default 10 s) answers 504 and stays counted as used, since it may have gone out. A run is forgotten once none of its orders is pending, never before.
- **What the page shows.** The order's frozen `after`, as text before the passkey control: the total and the delivery, then a list with each line (quantity, name, price, all frozen when the order was prepared, so a later catalog change doesn't show), never the live cart. `/confirm/<id>` also sends `content-security-policy: frame-ancestors 'none'`.
- **Two devices at once.** The ledger keeps one challenge per order, the newest, and uses it up on every attempt. When two devices go at the same moment the order is placed at most once: the device whose challenge is live wins; if the stale one arrives first, both are refused in text and either can try again. `e2e/mcp-confirm.spec.ts` holds both passkey prompts, releases the live one first and checks exactly one order and the loser's text.
- Still no confirm, decline, challenge or send tool, and neither the bearer token nor a capability reaches those routes.

## Passkey gate (D36)

`src/passkey.ts`. The ledger is on the server, so its `verify` checks the WebAuthn assertion in-process. There is no verify endpoint.

- The WebAuthn challenge is the ledger's own nonce (server-made, single use), as base64url. The page's `passkey()` hook builds its request options from it, with no `allowCredentials`, so credentials are discoverable.
- `verify` checks the clientData challenge, the origin, the RP ID, user verification and the signature counter, against this person's own credentials.
- `apply` places exactly the frozen `after` (the lines and total when the agent called `place_order`), once per record id.

Written fresh, not shared with `examples/grocery/server/webauthn.ts`, which serves a page-owned ledger. The pieces both have are:

- the one-time enrolment code printed in the terminal, five wrong tries, and enrolment refused during a run;
- `generateRegistrationOptions`/`verifyRegistrationResponse` with user verification required;
- `verifyAuthenticationResponse` with `requireUserVerification`, the expected origin and RP ID;
- reading the challenge out of `clientDataJSON` before trusting anything else;
- "place exactly the verified content, once per record".

They differ in where the challenge comes from (grocery's server makes its own and binds it to `{ recordId, content, nonce }`, because grocery's ledger nonce is made in the browser) and in where verify runs.

## History and receipts (D47–D49)

The server ledger is the main path when the agent works out of sight (D47). Every change is written in full to a `@ashiato/history` store (`memoryStore()` by default, `AppOptions.history` for the site's own), under the person.

- `GET /history`: the person's runs, newest first, each with its summary and its history page link. `/history/<batch>/*`: `remote()` over that run, the live ledger while it holds the run, else one opened from the store with `openBatch` (once, then reused). Both take the sign-in cookie only; an `Authorization` header (the MCP bearer token) is refused, and another person's run is a 404.
- `history.html` (`page/history.ts`) is the page the person lands on: the list, or one run's `ashi-review`. It focuses its title on load and passes `verifyRun`'s no-run mode (`e2e/mcp-history.spec.ts`).
- A receipt goes to `AppOptions.outbox` when a run ends: `receipt()` text and HTML, one link to `history.html?batch=<id>`, never an undo or confirm link.
- `place_order` sets `expiresAt` 24 hours ahead on the site's clock (`AppOptions.now`), so a week-old order can't be confirmed. Cart changes can be undone for 7 days (`undoForMs`); undoing a quantity or a substitute is refused with a reason (`canRevert`) when the cart line has changed since, by the person or a later change.

## Tests

`pnpm test` runs:

- the Node tests (`test/`, no ports). `server.test.ts` covers tools, tokens, runs and person routes. `history.test.ts` covers the history routes on a fake clock (a week later, after a restart), the expired order, the bearer token refused, and the receipt written to a file. `confirm.test.ts` covers the page route, the phone message and its limits, and the panel and status links. `passkey.test.ts` covers enrolment and confirm, with a software authenticator in `test/authenticator.ts` that can bend origin, RP ID, user verification and the counter.
- the Playwright tests (`e2e/`). `mcp-confirm.spec.ts` has a second browser context (the "phone") open the link from the fake outbox and confirm, with both devices trying at once. They run this server on 4311 and a **fake MCP Apps host** on 4312 (`e2e/host/`).
  - The host uses the ext-apps SDK's own `AppBridge` and `PostMessageTransport`. It renders the panel in an `allow-scripts`-only sandboxed frame under the spec's default CSP, and can drop `_meta` the way ChatGPT and Cursor were reported to.
  - The MCP client is the test's own, with the bearer token.
  - `fakeHost.reply(text)` draws a scripted model reply in the host's chat with the last result's status line under it. The test checks an honest reply passes `replyCheck` (`@ashiato/verify/reply`) and a lie ("I placed your order" plus the copied status line) fails exactly `reply-no-false-done`.

## Not done here

- **A real MCP Apps host** (D37, B's manual check): connect this server to a real host, run the story, undo once in the panel, then confirm once on the site. Record the date and host version here when done.
