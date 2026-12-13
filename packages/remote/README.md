# @ashiato/remote

A ledger the site's server owns, read and acted on by the person's own page through a proxy. The full contract is in `docs/SPEC.md` ("Remote ledger").

```ts
// Server
import { remote } from "@ashiato/remote/server";
import { toNode } from "@ashiato/remote/node"; // Node http, Connect, Express or Vite middleware
const handler = remote(request => ledgerForSession(request), { prefix: "/ashiato", authorize: (request, route) => isSignedInPerson(request) });
server.use(toNode(handler));

// Page
import { remoteLedger } from "@ashiato/remote/client";
connect(remoteLedger("/ashiato"));
```

- One ledger per person or session, from `ledgerFor`. `authorize` runs on every route, reads included.
- Only the person's own browser page: requests with an `Authorization` header are refused; every request needs `x-ashiato: 1` and same-origin fetch metadata or an allowed `Origin`; actions need JSON under 64 KiB. No CORS headers.
- No route records, registers or starts a run. `confirm` needs a proof the server ledger's `verify` accepts.
- Records are redacted per subscriber, by default with `redactValues` (no `before`, `after`, `refs` or `actor.operator`).
- **Exception:** the `challenge` reply carries the ledger's `Challenge` unchanged. Its `content` is canonical `{ action, target, after }`, so it includes `after`. This is intended: `challenge` is a person route, only the person's own authorized page gets it, and their passkey step must bind to exactly what is confirmed. `test/server.test.ts` ("challenge content") pins it.

- The snapshot and every SSE message are the protocol's shapes (`docs/PROTOCOL.md`, `protocol/*.schema.json`). Every snapshot says `protocol: "0.1"` (`PROTOCOL_VERSION`); `test/protocol.test.ts` validates them.

Tests: `pnpm test` runs the Node tests (`test/`) and the fixture page's Playwright test (`e2e/`, port `ASHIATO_REMOTE_PORT`, default 4231).
