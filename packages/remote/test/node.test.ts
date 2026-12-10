import { createServer, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { afterEach, expect, it } from "vitest";
import * as root from "../src/index.js";
import { toNode } from "../src/node.js";
import type { RemoteHandler } from "../src/server.js";
import { site } from "./helpers.js";

// Ports 4232–4233 are this file's (the package's range is 4231–4239; the fixture uses 4231).
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise((r) => {
          s.closeAllConnections();
          s.close(r);
        }),
    ),
  );
});

async function listen(port: number, handler: RemoteHandler, opts?: Parameters<typeof toNode>[1]) {
  const mw = toNode(handler, opts);

  const server = createServer((req, res) =>
    mw(req, res, () => {
      // The next middleware: counts the body bytes it receives.
      let n = 0;
      req.on("data", (c: Buffer) => {
        n += c.length;
      });
      req.on("end", () => res.end(String(n)));
    }),
  );

  servers.push(server);
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));

  return `http://127.0.0.1:${port}`;
}

it("toNode is exported from ./node only, not the root entry", () => {
  expect("toNode" in root).toBe(false);
  expect(typeof toNode).toBe("function");
});

it("a large POST outside the prefix reaches next() complete", async () => {
  const { handle } = site();
  const base = await listen(4232, handle);
  const body = Buffer.alloc(200_000, 120);
  const res = await fetch(`${base}/other/upload`, { method: "POST", body });
  expect(await res.text()).toBe("200000");
  // Inside the prefix the handler answers (here: refused, no x-ashiato header).
  expect((await fetch(`${base}/ashiato/revert`, { method: "POST", body: "{}" })).status).toBe(403);
});

it("waits for drain: a slow reader doesn't make it pull the whole body into memory", async () => {
  let pulled = 0;
  const chunk = new Uint8Array(64 * 1024);

  const handler = Object.assign(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>(
          {
            pull(c) {
              if (++pulled > 1000) c.close();
              else c.enqueue(chunk);
            },
          },
          { highWaterMark: 0 },
        ),
      ),
    { prefix: "/big" },
  );

  const base = await listen(4233, handler);
  await new Promise<void>((resolve, reject) => {
    const req = httpRequest(`${base}/big`, (res) => {
      res.pause(); // never reads
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 300);
    });

    req.on("error", (e) => ((e as NodeJS.ErrnoException).code === "ECONNRESET" ? resolve() : reject(e)));
    req.end();
  });
  expect(pulled).toBeLessThan(400);
});
