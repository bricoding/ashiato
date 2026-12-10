// The wire format between `remote()` (the site's server) and `remoteLedger()` (the page). Shared types only.
import type { Batch, ChangeRecord, Summary } from "@ashiato/core";

/** The custom header every request must carry (`x-ashiato: 1`). A cross-site form or plain link can't set it. */
export const HEADER = "x-ashiato";

/** The Ashiato protocol version the snapshot speaks (`docs/PROTOCOL.md`). Additive changes bump the minor. */
export const PROTOCOL_VERSION = "0.1";

/** Read routes: `GET <prefix>/events` (Server-Sent Events) and `GET <prefix>/state`. */
export const READ_ROUTES = ["events", "state"] as const;

/** Person routes: `POST <prefix>/<route>`, each one `Ledger` method. There is no record, register or startBatch route. */
export const PERSON_ROUTES = ["revert", "revert-all", "keep", "decline", "challenge", "confirm"] as const;

export type ReadRoute = (typeof READ_ROUTES)[number];

export type PersonRoute = (typeof PERSON_ROUTES)[number];

export type Route = ReadRoute | PersonRoute;

/** The events the stream carries: `LedgerSourceEvent`. */
export const STREAM_EVENTS = ["change", "batchstart", "batchend", "human", "active"] as const;

export type StreamEvent = (typeof STREAM_EVENTS)[number];

/**
 * The ledger's view at one point, redacted for one subscriber. `seq` counts the ledger's events
 * since the server first saw it; it orders snapshots and events within one `epoch`. `epoch` is
 * random per server-side hub: a new ledger for the session or a server restart starts a new epoch
 * (and `seq` from 0), and a page that sees a new epoch resyncs instead of waiting for old numbers.
 */
export interface Snapshot {
  /**
   * Added in protocol 0.1; `remote()` always sends it. Optional so a reader accepts a sender that
   * predates it, and ignores fields it doesn't know.
   */
  protocol?: typeof PROTOCOL_VERSION;
  epoch: string;
  seq: number;
  batch: Batch | null;
  records: ChangeRecord[];
  summary: Summary;
}

/**
 * One SSE message. The stream opens with `event: state` (data: a `Snapshot`), then sends one
 * message per ledger event (`event: <type>`, `id: <seq>`, data: `{ detail, state }`), where
 * `detail` is the event's detail redacted like the records, and `state` the snapshot just after it.
 */
export interface StreamMessage {
  detail: unknown;
  state: Snapshot;
}

/** A person route's reply body: the ledger's own result, unchanged, and the `epoch` and `seq` after it. */
export interface ActionReply<R = unknown> {
  result: R;
  epoch: string;
  seq: number;
}
