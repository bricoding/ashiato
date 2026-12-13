// The site's server side: one request handler that lets a person's own page read and act on the
// ledger the server holds for their session. Agents reach that ledger only through the site's own
// tools; this handler has no route that records, registers or starts a run.
import { redactValues } from "@ashiato/core";
import type { ChangeRecord, HumanDetail, Ledger } from "@ashiato/core";
import { HEADER, PERSON_ROUTES, PROTOCOL_VERSION, READ_ROUTES, STREAM_EVENTS } from "./wire.js";
import type { ActionReply, PersonRoute, Route, Snapshot, StreamEvent, StreamMessage } from "./wire.js";

export interface RemoteOptions {
  /** The path prefix the handler answers, e.g. "/ashiato". Requests outside it get `null`. */
  prefix: string;
  /**
   * The site's own check, run on every route (reads included) after the CSRF checks and before the
   * ledger is looked up: is this the signed-in person whose ledger `ledgerFor` will pick? Read the
   * session cookie; don't read the body. A throw or `false` refuses (403).
   */
  authorize(request: Request, route: Route): boolean | Promise<boolean>;
  /**
   * What a subscriber may see of each record, in the state, the stream and `human` details.
   * Default: `redactValues` (the default `export()`: no `before`, `after`, `refs` or `actor.operator`).
   * A site may let more out for an authorized person's own page, e.g. `{ ...redactValues(r), after: r.after }`
   * for the order the site's confirm page shows. Harness and MCP surfaces should keep the default.
   */
  redact?(record: ChangeRecord, request: Request): ChangeRecord;
  /**
   * Origins whose pages may call the handler (checked against `Origin` when a request has one).
   * Default: the request URL's own origin. Behind a proxy that rewrites the host, list the public origin.
   */
  origins?: readonly string[];
  /** Interval of SSE keep-alive comments. Default 15 s. */
  heartbeatMs?: number;
  /**
   * Most bytes a subscriber's stream may hold unread. A subscriber past it (a stalled or very slow
   * reader) is closed; its page reconnects and resyncs from a fresh snapshot. Default 1 MiB.
   */
  maxQueueBytes?: number;
}

/** Picks the ledger for this request: the signed-in person's or session's own, never one shared by every user. */
export type LedgerFor = (request: Request) => Ledger | null | undefined | Promise<Ledger | null | undefined>;

/** A Fetch-style handler. `remote()` sets `prefix`, so `toNode` can pass other paths on without touching them. */
export type RemoteHandler = ((request: Request) => Promise<Response | null>) & { readonly prefix?: string };

/** Biggest request body accepted (a WebAuthn assertion is a few kB). */
const MAX_BODY = 64 * 1024;

const BASE_HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8", ...extra },
  });

const refuse = (status: number, error: string, extra?: Record<string, string>) => json(status, { error }, extra);

/* ---------- One hub per ledger: numbers its events and fans them out ---------- */

interface Subscriber {
  send(type: StreamEvent, seq: number, detail: unknown): void;
  /** Ends this subscriber's stream with an error; its page reconnects. */
  close(reason: string): void;
}

interface Hub {
  /** Random per hub. `seq` restarts at 0 with every new hub (a new ledger, a server restart), so pages compare both. */
  epoch: string;
  seq: number;
  subscribers: Set<Subscriber>;
}

const hubs = new WeakMap<Ledger, Hub>();

function hubFor(ledger: Ledger): Hub {
  let hub = hubs.get(ledger);

  if (hub) return hub;
  const h: Hub = { epoch: crypto.randomUUID(), seq: 0, subscribers: new Set() };

  for (const type of STREAM_EVENTS) {
    ledger.addEventListener(type, (e) => {
      const seq = ++h.seq;
      const detail = (e as CustomEvent).detail;

      for (const s of h.subscribers) {
        // One subscriber's failure (a throwing redact, a closed stream) drops only that subscriber,
        // and never reaches the ledger's listener as a throw.
        try {
          s.send(type, seq, detail);
        } catch {
          h.subscribers.delete(s);

          try {
            s.close("This stream stopped. Reconnect to resync.");
          } catch {
            /* already closed */
          }
        }
      }
    });
  }

  hubs.set(ledger, h);

  return h;
}

function snapshot(ledger: Ledger, hub: Hub, seq: number, redact: (r: ChangeRecord) => ChangeRecord): Snapshot {
  return {
    protocol: PROTOCOL_VERSION,
    epoch: hub.epoch,
    seq,
    batch: ledger.batch,
    records: ledger.current().map(redact),
    summary: ledger.summary(),
  };
}

function redactDetail(type: StreamEvent, detail: unknown, redact: (r: ChangeRecord) => ChangeRecord): unknown {
  if (type === "change") return redact(detail as ChangeRecord);

  if (type === "human") {
    const d = detail as HumanDetail;

    if (d.kind === "revert-all") {
      return {
        ...d,
        records: d.records.map(redact),
        ...(d.failed ? { failed: { ...d.failed, record: redact(d.failed.record) } } : {}),
      };
    }

    return { ...d, record: redact(d.record) };
  }

  return detail; // batchstart / batchend: a Batch (no operator); active: a Target
}

/* ---------- Checks every request passes ---------- */

/**
 * Only the person's own page, in a browser, on this site: no `Authorization` header (an agent's or
 * API client's credential, such as an MCP agent's OAuth token, is never a person's session), the
 * custom header, same-origin fetch metadata, an allowed `Origin`, and a JSON body for actions.
 */
function firstParty(request: Request, origins: readonly string[] | undefined, post: boolean): Response | null {
  const h = request.headers;

  if (h.has("authorization"))
    return refuse(403, "Agent and API credentials are not accepted here. Use the person's own page.");

  if (h.get(HEADER) !== "1") return refuse(403, `Missing the ${HEADER} header.`);
  const site = h.get("sec-fetch-site");
  const origin = h.get("origin");

  if (site !== null && site !== "same-origin") return refuse(403, "Cross-site requests are refused.");
  const allowed = origins ?? [new URL(request.url).origin];

  if (origin !== null && !allowed.includes(origin)) return refuse(403, "Cross-origin requests are refused.");

  if (site === null && origin === null) return refuse(403, "Only a browser page on this site may call this.");

  if (post) {
    const type = (h.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();

    if (type !== "application/json") return refuse(415, "Send JSON.");
  }

  return null;
}

/** Reads the body counting bytes, and stops (cancels the stream) as soon as it passes `MAX_BODY`, with or without a declared length. */
async function readBody(request: Request): Promise<Record<string, unknown> | Response> {
  const declared = Number(request.headers.get("content-length") ?? 0);

  if (declared > MAX_BODY) {
    await request.body?.cancel().catch(() => {});

    return refuse(413, "Too large.");
  }

  const chunks: Uint8Array[] = [];
  let size = 0;

  if (request.body) {
    const reader = request.body.getReader();

    for (;;) {
      const { value, done } = await reader.read();

      if (done) break;
      size += value.byteLength;

      if (size > MAX_BODY) {
        await reader.cancel().catch(() => {});

        return refuse(413, "Too large.");
      }

      chunks.push(value);
    }
  }

  const bytes = new Uint8Array(size);
  let at = 0;

  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }

  let text: string;

  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return refuse(400, "Not UTF-8.");
  }

  let body: unknown;

  try {
    body = JSON.parse(text);
  } catch {
    return refuse(400, "Not JSON.");
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) return refuse(400, "Send a JSON object.");

  return body as Record<string, unknown>;
}

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;

/* ---------- The handler ---------- */

/**
 * Returns a request handler (Fetch API `Request` → `Response`, or `null` outside `opts.prefix`) for:
 *
 * - `GET <prefix>/events`: Server-Sent Events. Opens with `event: state` (a `Snapshot`), then one
 *   message per `change`, `batchstart`, `batchend`, `human` and `active`, each with its `seq` as `id`.
 * - `GET <prefix>/state`: a `Snapshot` (`current()`, `summary()`, `batch`).
 * - `POST <prefix>/revert|revert-all|keep|decline|challenge|confirm` with a JSON body
 *   (`{ id }`; `revert-all`: `{ batch? }`; `confirm`: `{ id, proof }`). The reply is
 *   `{ result, epoch, seq }`: the ledger's own result, refusals included, unchanged.
 *
 * Every request must come from the person's own browser page (see `firstParty`), then pass
 * `authorize`; `ledgerFor` then picks that person's ledger (none: 404). `confirm` still needs a
 * proof the ledger's own `verify` accepts. Records are redacted for each subscriber. No CORS headers.
 */
export function remote(ledgerFor: LedgerFor, opts: RemoteOptions): RemoteHandler {
  const prefix = opts.prefix.replace(/\/+$/, "");
  const heartbeatMs = opts.heartbeatMs ?? 15_000;
  const maxQueueBytes = opts.maxQueueBytes ?? 1024 * 1024;
  const routes = new Set<string>([...READ_ROUTES, ...PERSON_ROUTES]);

  const handler = async (request: Request): Promise<Response | null> => {
    const path = new URL(request.url).pathname;

    if (path !== prefix && !path.startsWith(`${prefix}/`)) return null;
    const route = path.slice(prefix.length + 1);

    if (!routes.has(route)) return refuse(404, "Not found.");
    const read = (READ_ROUTES as readonly string[]).includes(route);
    const method = request.method.toUpperCase();

    if (read ? method !== "GET" : method !== "POST")
      return refuse(405, "Method not allowed.", { allow: read ? "GET" : "POST" });

    const bad = firstParty(request, opts.origins, !read);

    if (bad) return bad;
    let ok = false;

    try {
      ok = await opts.authorize(request, route as Route);
    } catch {
      ok = false;
    }

    if (!ok) return refuse(403, "Not allowed.");
    const ledger = await ledgerFor(request);

    if (!ledger) return refuse(404, "No ledger for this session.");
    const hub = hubFor(ledger);
    const redact = (r: ChangeRecord) => (opts.redact ? opts.redact(r, request) : redactValues(r));

    if (route === "state") return json(200, snapshot(ledger, hub, hub.seq, redact));

    if (route === "events") return stream(request, ledger, hub, redact, heartbeatMs, maxQueueBytes);

    const body = await readBody(request);

    if (body instanceof Response) return body;
    const result = await personAction(ledger, route as PersonRoute, body);

    if (result instanceof Response) return result;
    const reply: ActionReply = { result, epoch: hub.epoch, seq: hub.seq };

    return json(200, reply);
  };

  return Object.assign(handler, { prefix });
}

async function personAction(ledger: Ledger, route: PersonRoute, body: Record<string, unknown>): Promise<unknown> {
  if (route === "revert-all") {
    if (body.batch !== undefined && !isId(body.batch)) return refuse(400, "batch must be a record batch id.");

    return ledger.revertAll(body.batch === undefined ? undefined : { batch: body.batch });
  }

  const id = body.id;

  if (!isId(id)) return refuse(400, "id must be a record id.");

  switch (route) {
    case "revert":
      return ledger.revert(id);
    case "keep":
      return ledger.keep(id);
    case "decline":
      return ledger.decline(id);
    case "challenge":
      return ledger.challenge(id);
    case "confirm":
      return ledger.confirm(id, body.proof);
  }
}

function stream(
  request: Request,
  ledger: Ledger,
  hub: Hub,
  redact: (r: ChangeRecord) => ChangeRecord,
  heartbeatMs: number,
  maxQueueBytes: number,
): Response {
  const enc = new TextEncoder();
  const unmetered = new WeakSet<Uint8Array>();
  let sub: Subscriber | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const stop = () => {
    if (sub) hub.subscribers.delete(sub);
    sub = undefined;

    if (timer) clearInterval(timer);
    timer = undefined;
  };

  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const fail = (reason: string) => {
          stop();

          try {
            controller.error(new Error(reason));
          } catch {
            /* already closed */
          }
        };

        const write = (s: string, free = false) => {
          const chunk = enc.encode(s);

          if (free) unmetered.add(chunk);

          try {
            controller.enqueue(chunk);
          } catch {
            stop();

            return;
          }

          // Backpressure: a reader this far behind is closed rather than buffered without end. It resyncs on reconnect.
          if ((controller.desiredSize ?? 0) < 0) fail("This page fell too far behind. Reconnect to resync.");
        };

        try {
          // The opening snapshot is not counted: however big, a page must get it.
          write(`retry: 1000\nevent: state\ndata: ${JSON.stringify(snapshot(ledger, hub, hub.seq, redact))}\n\n`, true);
        } catch {
          return fail("Couldn't prepare the state for this page.");
        }

        sub = {
          send(type, seq, detail) {
            const msg: StreamMessage = {
              detail: redactDetail(type, detail, redact),
              state: snapshot(ledger, hub, seq, redact),
            };

            write(`event: ${type}\nid: ${seq}\ndata: ${JSON.stringify(msg)}\n\n`);
          },
          close: fail,
        };
        hub.subscribers.add(sub);
        timer = setInterval(() => write(": keep-alive\n\n"), heartbeatMs);
        (timer as { unref?: () => void }).unref?.();
        request.signal?.addEventListener("abort", () => {
          stop();

          try {
            controller.close();
          } catch {
            /* closed */
          }
        });
      },
      cancel: stop,
    },
    { highWaterMark: maxQueueBytes, size: (chunk) => (unmetered.has(chunk) ? 0 : chunk.byteLength) },
  );

  return new Response(body, {
    status: 200,
    headers: { ...BASE_HEADERS, "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" },
  });
}
