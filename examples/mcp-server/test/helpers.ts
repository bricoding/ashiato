import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createApp } from "../src/app.ts";
import type { App, AppOptions } from "../src/app.ts";

export const ORIGIN = "http://localhost:4311";

export const ANA = {
  id: "ana",
  name: "Ana",
  mcpToken: "mcp-token-ana",
  signinCode: "signin-ana",
  enrolCode: "enrol-ana",
  phone: "+1 555 0100",
};

export const BEN = {
  id: "ben",
  name: "Ben",
  mcpToken: "mcp-token-ben",
  signinCode: "signin-ben",
  enrolCode: "enrol-ben",
  phone: "+1 555 0199",
};

export function makeApp(over: Partial<AppOptions> = {}): App {
  return createApp({ origin: ORIGIN, people: [ANA, BEN], idleMs: 60_000, log: () => {}, ...over });
}

/** Calls the app as Node's http server would, failing on a path it doesn't serve. */
export const call = async (app: App, req: Request): Promise<Response> => {
  const res = await app.fetch(req);

  if (!res) throw new Error(`Not served: ${req.url}`);

  return res;
};

/** An MCP client for this person's bearer token, talking to the app in-process. */
export async function agent(app: App, token = ANA.mcpToken): Promise<Client> {
  const client = new Client({ name: "test-agent", version: "0.0.0" });

  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
    authProvider: { token: async () => token },
    fetch: (url, init) => call(app, new Request(url, init)),
  });

  await client.connect(transport);

  return client;
}

/** A request from the person's own page: same-origin fetch metadata and Origin, the session cookie. */
export function page(
  path: string,
  o: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
): Request {
  const method = o.method ?? (o.body === undefined ? "GET" : "POST");

  const headers: Record<string, string> = {
    "sec-fetch-site": "same-origin",
    origin: ORIGIN,
    "x-ashiato": "1",
    ...o.headers,
  };

  if (o.cookie) headers.cookie = o.cookie;

  if (o.body !== undefined) headers["content-type"] = "application/json";

  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
  });
}

/** Signs in with the terminal code; returns the cookie. */
export async function signIn(app: App, code = ANA.signinCode): Promise<string> {
  const res = await call(app, page("/signin", { body: { code } }));

  if (res.status !== 200) throw new Error(`sign-in: ${res.status} ${await res.text()}`);
  const set = res.headers.get("set-cookie")!;

  return set.split(";")[0]!;
}

export const textOf = (r: { content?: unknown }) =>
  ((r.content ?? []) as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
