// @ashiato/remote: a server-owned ledger that the site page reads through a proxy.
// `remote()` runs on the site's server; `remoteLedger()` in the page. Import `@ashiato/remote/server`
// or `@ashiato/remote/client` to keep the other half out of a bundle; `toNode` is in `@ashiato/remote/node`.
export { remote } from "./server.js";

export type { LedgerFor, RemoteHandler, RemoteOptions } from "./server.js";

export { RemoteLedger, remoteLedger } from "./client.js";

export type { RemoteLedgerOptions } from "./client.js";

export { HEADER, PERSON_ROUTES, PROTOCOL_VERSION, READ_ROUTES, STREAM_EVENTS } from "./wire.js";

export type { ActionReply, PersonRoute, ReadRoute, Route, Snapshot, StreamEvent, StreamMessage } from "./wire.js";
