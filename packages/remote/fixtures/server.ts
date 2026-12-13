// The fixture site's server: one Ledger per browser session, held here, read by the page through
// `remote()`. Loaded by Vite (ssrLoadModule) so it can import the workspace's TypeScript sources.
//
// - `POST /fixture/session` starts a session (an HttpOnly, SameSite=Strict cookie) if there is none.
// - `POST /fixture/agent` stands in for the site's own tools being called by an agent (as an MCP
//   server would): one reversible change and one irreversible order, recorded on this session's
//   ledger. It is not part of `remote()`, which has no way to record.
// - `/ashiato/*` is `remote()`.
import { randomUUID } from "node:crypto";
import { Ledger, redactValues } from "@ashiato/core";
import type { Actor } from "@ashiato/core";
import { remote } from "../src/server.js";
import { TEST_PROOF } from "./proof.js";

interface Session {
  ledger: Ledger;
  cart: Set<string>;
  placed: string[];
}

const sessions = new Map<string, Session>();
const agent: Actor = { kind: "agent", name: "Fixture agent", via: "mcp" };
const sidOf = (cookie: string | null) => /(?:^|;\s*)ashi_fixture=([^;]+)/.exec(cookie ?? "")?.[1];

function newSession(): Session {
  const s: Session = { ledger: null!, cart: new Set(), placed: [] };

  // The test verify: a proof made with the server's secret for this very challenge.
  const ledger = new Ledger({
    verify: ({ challenge, proof }) => {
      const p = proof as { token?: unknown; nonce?: unknown } | null;

      return !!p && p.token === TEST_PROOF && p.nonce === challenge.nonce;
    },
  });

  ledger.register("cart.add", {
    risk: "reversible",
    creates: true,
    apply: (r) => {
      s.cart.add(r.target.id);
    },
    revert: (r) => {
      s.cart.delete(r.target.id);
    },
  });
  ledger.register("order.place", {
    risk: "irreversible",
    apply: (r) => {
      s.placed.push(r.id);
    },
  });
  s.ledger = ledger;

  return s;
}

const handler = remote((req) => sessions.get(sidOf(req.headers.get("cookie")) ?? "")?.ledger, {
  prefix: "/ashiato",
  authorize: (req) => sessions.has(sidOf(req.headers.get("cookie")) ?? ""),
  // The person's own page may see the order's frozen content, for its confirm step. Nothing else.
  redact: (r) => (r.risk === "irreversible" ? { ...redactValues(r), after: r.after } : redactValues(r)),
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

export async function handle(req: Request): Promise<Response | null> {
  const path = new URL(req.url).pathname;

  if (path === "/fixture/session" || path === "/fixture/agent") {
    if (req.method !== "POST") return json(405, { error: "Use POST" });

    if (req.headers.get("sec-fetch-site") !== "same-origin") return json(403, { error: "Same origin only" });
    let sid = sidOf(req.headers.get("cookie"));

    if (path === "/fixture/session") {
      if (sid && sessions.has(sid)) return json(200, { ok: true });
      sid = randomUUID();
      sessions.set(sid, newSession());

      return json(200, { ok: true }, { "set-cookie": `ashi_fixture=${sid}; Path=/; HttpOnly; SameSite=Strict` });
    }

    const s = sid ? sessions.get(sid) : undefined;

    if (!s) return json(403, { error: "No session" });
    s.ledger.startBatch("Restock the pantry", agent);
    await s.ledger.record({
      action: "cart.add",
      target: { id: "line-tea", label: "Green tea" },
      before: { qty: 0 },
      after: { qty: 1 },
      summary: "Added green tea",
    });
    await s.ledger.record({
      action: "order.place",
      target: { id: "order", label: "Order" },
      after: { lines: [{ sku: "tea", qty: 1 }], total: 3.5 },
      summary: "Place the order",
    });
    s.ledger.endBatch();

    return json(200, { ok: true });
  }

  return handler(req);
}
