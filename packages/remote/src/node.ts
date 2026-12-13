// Runs a `remote()` handler on Node's http server, or as Connect/Express/Vite middleware.
// Import it from `@ashiato/remote/node`.
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RemoteHandler } from "./server.js";

export type NodeMiddleware = (req: IncomingMessage, res: ServerResponse, next?: (err?: unknown) => void) => void;

export interface ToNodeOptions {
  /**
   * Which paths go to the handler. Default: the handler's own `prefix` (as `remote()` sets it), else every path.
   * Anything else goes to `next` untouched, body included.
   */
  match?(pathname: string): boolean;
}

/**
 * Adapts a Fetch-style handler. A request outside `match` goes straight to `next` (or gets a 404)
 * with its body unread; so does one the handler answers `null`, if its body was never read.
 * Writes respect backpressure: it waits for `drain` before reading more of the response.
 */
export function toNode(handler: RemoteHandler, opts: ToNodeOptions = {}): NodeMiddleware {
  const prefix = handler.prefix;
  const match = opts.match ?? (prefix ? (p: string) => p === prefix || p.startsWith(`${prefix}/`) : () => true);

  return (req, res, next) => {
    const pass = () => {
      if (next) next();
      else {
        res.statusCode = 404;
        res.end();
      }
    };

    const proto = (req.socket as { encrypted?: boolean }).encrypted ? "https" : "http";
    const url = new URL(req.url ?? "/", `${proto}://${req.headers.host ?? "localhost"}`);

    if (!match(url.pathname)) return pass();

    const done = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) done.abort();
    });
    void (async () => {
      const headers = new Headers();

      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined) continue;

        for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one);
      }

      const method = (req.method ?? "GET").toUpperCase();
      // The body stream is made only when the handler reads it, so an unread body stays in `req`.
      let body: ReadableStream<Uint8Array> | undefined;

      const lazy =
        method === "GET" || method === "HEAD"
          ? undefined
          : new ReadableStream<Uint8Array>(
              {
                start: () => {},
                pull: async (c) => {
                  body ??= Readable.toWeb(req) as ReadableStream<Uint8Array>;
                  const reader = body.getReader();

                  try {
                    const { value, done: end } = await reader.read();

                    if (end) c.close();
                    else c.enqueue(value);
                  } finally {
                    reader.releaseLock();
                  }
                },
                cancel: () => {
                  req.resume();
                },
              },
              { highWaterMark: 0 },
            );

      const request = new Request(url, {
        method,
        headers,
        signal: done.signal,
        ...(lazy ? { body: lazy, duplex: "half" } : {}),
      } as RequestInit);

      const response = await handler(request);

      if (!response) {
        if (!body) return pass();
        res.statusCode = 404;
        res.end();

        return;
      }

      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));

      if (!response.body) {
        res.end();

        return;
      }

      res.flushHeaders();
      const reader = response.body.getReader();
      done.signal.addEventListener("abort", () => {
        void reader.cancel().catch(() => {});
      });

      for (;;) {
        const { value, done: end } = await reader.read();

        if (end || done.signal.aborted) break;

        if (!res.write(value)) {
          await new Promise<void>((r) => {
            const go = () => {
              res.off("drain", go);
              res.off("close", go);
              r();
            };

            res.on("drain", go);
            res.on("close", go);
          });
        }
      }

      res.end();
    })().catch((err) => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end();
      } else res.destroy(err as Error);
    });
  };
}
