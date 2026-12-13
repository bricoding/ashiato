import { Ledger, redactValues } from "@ashiato/core";
import type { Actor, ChangeRecord, RecordInput } from "@ashiato/core";
import { remote } from "../src/server.js";
import type { RemoteOptions } from "../src/server.js";
import type { Route } from "../src/wire.js";

export const ORIGIN = "https://shop.test";
export const PREFIX = "/ashiato";
export const agent: Actor = { kind: "agent", name: "Shopping agent", via: "mcp" };

/** Stands in for the site's server-side check of the person's assertion. Page script never has it. */
export const PROOF = "assertion-signed-by-the-person";

export function shopLedger(): Ledger {
  const ledger = new Ledger({ verify: ({ proof }) => proof === PROOF });
  const noop = () => {};

  ledger.register("cart.add", { risk: "reversible", creates: true, apply: noop, revert: noop });
  ledger.register("order.place", { risk: "irreversible", apply: noop });

  return ledger;
}

export const add = (sku: string, label: string, over: Partial<RecordInput> = {}): RecordInput => ({
  action: "cart.add",
  target: { id: `line-${sku}`, label },
  before: { sku, qty: 0 },
  after: { sku, qty: 1, price: 4.2 },
  summary: `Added ${label}`,
  refs: [{ kind: "test-ref", id: "r1" }],
  ...over,
});

export const order: RecordInput = {
  action: "order.place",
  target: { id: "order", label: "Order" },
  after: { lines: [{ sku: "eggs", qty: 1 }], total: 4.2 },
  summary: "Place the order",
};

/** The agent's run, as the site's own tools would record it on the server. */
export async function run(ledger: Ledger, flag = false) {
  ledger.startBatch("Reorder my usual groceries", agent);

  const eggs = await ledger.record(
    add("eggs", "Free-range eggs", flag ? { flag: { reason: "Pricier than usual" } } : {}),
  );

  const o = await ledger.record(order);
  ledger.endBatch();

  return { eggs, o };
}

/** The site's sessions: one ledger per session cookie, created on demand. */
export function site(opts: Partial<RemoteOptions> = {}) {
  const ledgers = new Map<string, Ledger>();
  const authorized: { route: Route; sid: string | undefined }[] = [];
  let allow = true;
  const sidOf = (req: Request) => /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1];

  const ledgerOf = (sid: string) => {
    let l = ledgers.get(sid);

    if (!l) {
      l = shopLedger();
      ledgers.set(sid, l);
    }

    return l;
  };

  const handle = remote(
    (req) => {
      const s = sidOf(req);

      return s ? ledgers.get(s) : undefined;
    },
    {
      prefix: PREFIX,
      authorize: (req, route) => {
        const sid = sidOf(req);
        authorized.push({ route, sid });

        return allow && !!sid && ledgers.has(sid);
      },
      ...opts,
    },
  );

  return {
    handle,
    ledgers,
    ledgerOf,
    authorized,
    deny: () => {
      allow = false;
    },
  };
}

export interface Ask {
  method?: string;
  body?: unknown;
  sid?: string;
  headers?: Record<string, string | null>;
}

/** A request as the person's own page sends it: same origin, the custom header, the session cookie. */
export function browser(route: string, ask: Ask = {}): Request {
  const method = ask.method ?? (route === "events" || route === "state" ? "GET" : "POST");

  const headers: Record<string, string> = {
    [`x-ashiato`]: "1",
    "sec-fetch-site": "same-origin",
    "sec-fetch-mode": "cors",
  };

  if (method === "POST") {
    headers["content-type"] = "application/json";
    headers.origin = ORIGIN;
  }

  if (ask.sid ?? "a") headers.cookie = `sid=${ask.sid ?? "a"}`;

  for (const [k, v] of Object.entries(ask.headers ?? {})) {
    if (v === null) delete headers[k];
    else headers[k] = v;
  }

  return new Request(`${ORIGIN}${PREFIX}/${route}`, {
    method,
    headers,
    body: method === "POST" ? (typeof ask.body === "string" ? ask.body : JSON.stringify(ask.body ?? {})) : undefined,
  });
}

/** Calls a person route and returns the reply body. */
export async function act(
  handle: (r: Request) => Promise<Response | null>,
  route: string,
  body: unknown,
  ask: Ask = {},
) {
  const res = (await handle(browser(route, { ...ask, body })))!;

  return {
    status: res.status,
    body: (await res.json()) as { result?: Record<string, unknown>; seq?: number; error?: string },
    res,
  };
}

export interface Message {
  event: string;
  id?: string;
  data: unknown;
}

/** Reads SSE messages from a stream response until `until` returns true (or `max` messages). */
export async function readStream(
  res: Response,
  until: (m: Message, all: Message[]) => boolean,
  max = 50,
): Promise<Message[]> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  const out: Message[] = [];
  let buf = "";

  try {
    while (out.length < max) {
      const { value, done } = await reader.read();

      if (done) break;
      buf += value;
      let i: number;

      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const m: Message = { event: "message", data: undefined };
        const data: string[] = [];

        for (const line of chunk.split("\n")) {
          if (line.startsWith(":")) continue;
          const [k, ...rest] = line.split(":");
          const v = rest.join(":").replace(/^ /, "");

          if (k === "event") m.event = v;
          else if (k === "id") m.id = v;
          else if (k === "data") data.push(v);
        }

        if (!data.length) continue;
        m.data = JSON.parse(data.join("\n"));
        out.push(m);

        if (until(m, out)) return out;
      }
    }

    return out;
  } finally {
    await reader.cancel();
  }
}

/** Every record the default redaction would let out. */
export const redacted = (r: ChangeRecord) => redactValues(r);
