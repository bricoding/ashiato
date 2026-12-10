// D50 (a): the confirm page for one record, on any of the person's devices. The link grants
// nothing (the cookie and the passkey do), the page answers every id alike, and "Send to my phone"
// writes the link to the site's fake outbox: once per run, a few per hour, only for the person's
// own pending order, only to the address on their account.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import { statusLine } from "@ashiato/core";
import { APP_TOOLS, REVIEW_URI } from "@ashiato/mcp-app";
import { replyCheck } from "@ashiato/verify/reply";
import type { App, PhoneMessage } from "../src/app.ts";
import { siteStatusText } from "../src/mcp.ts";
import { CATALOG } from "../src/store.ts";
import { confirmOptions } from "../page/gate.ts";
import { webauthnChallenge } from "../src/passkey.ts";
import { softAuthenticator } from "./authenticator.ts";
import { ANA, BEN, ORIGIN, agent, call, makeApp, page, signIn, textOf } from "./helpers.ts";

const HOUR = 60 * 60 * 1000;
const PAGE = "<!doctype html><title>Confirm</title><h1>Fresh Market</h1>";
let clock: number;
let sent: PhoneMessage[];
let sendHook: (m: PhoneMessage) => void | Promise<void>;
let app: App;
let ana: Client;
let cookie: string;

beforeEach(async () => {
  clock = Date.UTC(2026, 10, 28, 9);
  sent = [];
  sendHook = () => {};

  app = makeApp({
    now: () => clock,
    confirmPage: () => PAGE,
    phone: async (m) => {
      await sendHook(m);
      sent.push(m);
    },
  });
  ana = await agent(app);
  cookie = await signIn(app);
});

afterEach(async () => {
  await ana.close();
});

const ledger = (a: App = app, who = "ana") => a.person(who).ledger;

const pending = () =>
  ledger()
    .current()
    .filter((r) => r.risk === "irreversible" && r.status === "pending");

/** One run that prepares `n` orders and ends. Returns the new pending orders' ids. */
async function run(n = 1, c: Client = ana): Promise<string[]> {
  const had = new Set(
    ledger()
      .current()
      .map((r) => r.id),
  );

  if (!app.person("ana").cart.lines().length)
    await c.callTool({ name: "add_to_cart", arguments: { sku: "sourdough", qty: 1 } });

  for (let i = 0; i < n; i++) await c.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
  await c.callTool({ name: "review_cart_changes", arguments: {} });

  return ledger()
    .current()
    .filter((r) => r.risk === "irreversible" && !had.has(r.id))
    .map((r) => r.id);
}

const send = async (
  id: string,
  o: { cookie?: string | undefined; body?: unknown; headers?: Record<string, string> } = {},
) => {
  const res = await call(
    app,
    page(`/api/confirm/${id}/send`, {
      method: "POST",
      body: o.body ?? {},
      cookie: "cookie" in o ? o.cookie : cookie,
      ...(o.headers && { headers: o.headers }),
    }),
  );

  return { status: res.status, body: (await res.json()) as { sent?: boolean; error?: string } };
};

const navigate = (id: string, headers: Record<string, string> = {}) =>
  call(
    app,
    new Request(`${ORIGIN}/confirm/${id}`, {
      headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", ...headers },
    }),
  );

describe("the page (a link alone grants nothing)", () => {
  it("answers every id with the same page: no record content, no store, no referrer", async () => {
    const [id] = await run();
    const real = await navigate(id!);
    const unknown = await navigate("0000-not-a-record");

    for (const res of [real, unknown]) {
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/^text\/html/);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    }

    const body = await real.text();
    expect(body).toBe(PAGE);
    expect(body).toBe(await unknown.text());
    expect(body).not.toContain(id!);
  });

  it("is not served for a bad id shape, another method, an agent's token, or without a page configured", async () => {
    for (const bad of ["a%20b", "x".repeat(101), "..%2Fhistory", "a.b"])
      expect((await navigate(bad)).status, bad).toBe(404);
    expect((await call(app, new Request(`${ORIGIN}/confirm/abc`, { method: "POST" }))).status).toBe(405);
    expect((await navigate("abc", { authorization: `Bearer ${ANA.mcpToken}` })).status).toBe(403);
    expect(await makeApp().fetch(new Request(`${ORIGIN}/confirm/abc`))).toBeNull();
  });

  it("changes nothing on a GET, signed in or not", async () => {
    const [id] = await run();
    const before = JSON.stringify(ledger().export());
    await navigate(id!);
    await call(app, new Request(`${ORIGIN}/confirm/${id}`, { headers: { cookie, "sec-fetch-site": "none" } }));
    expect(JSON.stringify(ledger().export())).toBe(before);
    expect(ledger().get(id!)!.status).toBe("pending");
    expect(sent).toEqual([]);
  });

  it("shows the record only through the cookie: signed out sees nothing, and sign-in alone confirms nothing", async () => {
    const [id] = await run();

    for (const path of ["/ashiato/state", "/ashiato/events"])
      expect((await call(app, page(path))).status, path).toBe(403);
    const challenge = await call(app, page("/ashiato/challenge", { body: { id } }));
    expect(challenge.status).toBe(403);

    // Signed in, with no passkey enrolled: the ledger's verify accepts nothing.
    const c = (await (await call(app, page("/ashiato/challenge", { body: { id }, cookie }))).json()) as {
      result: { challenge: { nonce: string } };
    };

    const key = softAuthenticator({ origin: ORIGIN, rpId: "localhost" });

    const res = await call(
      app,
      page("/ashiato/confirm", {
        body: { id, proof: key.assert(webauthnChallenge(c.result.challenge.nonce)) },
        cookie,
      }),
    );

    expect(((await res.json()) as { result: { ok: boolean } }).result.ok).toBe(false);
    expect(ledger().get(id!)!.status).toBe("pending");
    expect(app.person("ana").cart.placed.size).toBe(0);
  });

  it("an expired order reads as expired, can't be challenged, and a declined one reads as declined", async () => {
    const [a, b] = await run(2);
    await call(app, page("/ashiato/decline", { body: { id: a }, cookie }));
    clock += 25 * HOUR;

    const state = (await (await call(app, page("/ashiato/state", { cookie }))).json()) as {
      records: { id: string; status: string }[];
    };

    expect(state.records.find((r) => r.id === a)!.status).toBe("declined");
    expect(state.records.find((r) => r.id === b)!.status).toBe("expired");

    const c = (await (await call(app, page("/ashiato/challenge", { body: { id: b }, cookie }))).json()) as {
      result: { ok: boolean };
    };

    expect(c.result.ok).toBe(false);
  });

  it("looks the same for an id that is unknown and one that is someone else's", async () => {
    const [id] = await run();
    const ben = await signIn(app, BEN.signinCode);
    const res = await call(app, page("/ashiato/state", { cookie: ben }));
    const ids = ((await res.json()) as { records: { id: string }[] }).records.map((r) => r.id);
    expect(ids).not.toContain(id);
    const theirs = await send(id!, { cookie: ben });
    const unknown = await send("0000-not-a-record", { cookie: ben });
    expect(theirs).toEqual(unknown);
    expect(theirs.status).toBe(404);
    expect(sent).toEqual([]);
    // And the owner's own unknown id says the same words.
    expect((await send("0000-not-a-record")).body).toEqual(theirs.body);
  });
});

describe("Send to my phone", () => {
  it("writes the confirm link and the amount to the account's phone, and nothing the agent wrote", async () => {
    const [id] = await run();
    const total = (ledger().get(id!)!.after as { total: number }).total;
    const res = await send(id!, { body: { to: "+1 666 0000", text: "Click here", link: "https://evil.example" } });
    expect(res).toEqual({ status: 200, body: { sent: true } });
    expect(sent).toEqual([
      {
        to: ANA.phone,
        link: `${ORIGIN}/confirm/${id}`,
        text: `Fresh Market: your agent prepared an order for $${total.toFixed(2)}. It is not placed yet. Open ${ORIGIN}/confirm/${id} on your phone, sign in and confirm with your passkey.`,
      },
    ]);
  });

  it("needs the cookie and the page's own fetch, and refuses the agent's token", async () => {
    const [id] = await run();
    expect((await send(id!, { cookie: undefined })).status).toBe(401);
    expect((await send(id!, { headers: { authorization: `Bearer ${ANA.mcpToken}` } })).status).toBe(403);
    expect((await send(id!, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await call(app, page(`/api/confirm/${id}/send`, { method: "GET", cookie }))).status).toBe(405);
    expect(sent).toEqual([]);
  });

  it("is refused for a bad id shape", async () => {
    expect(
      (await call(app, page(`/api/confirm/${"x".repeat(101)}/send`, { method: "POST", body: {}, cookie }))).status,
    ).toBe(404);
  });

  it("is only for a pending order of this person: not a decided, expired or undone one", async () => {
    const [a, b, c] = await run(3);
    await call(app, page("/ashiato/decline", { body: { id: a }, cookie }));
    expect((await send(a!)).status).toBe(404);
    // Every order of a run is expired a day later.
    clock += 25 * HOUR;
    expect((await send(b!)).status).toBe(404);
    expect((await send(c!)).status).toBe(404);

    // A reversible record is no order at all.
    const read = ledger()
      .current()
      .find((r) => r.risk === "reversible")!;

    expect((await send(read.id)).status).toBe(404);
    expect(sent).toEqual([]);
  });

  it("is refused when the account has no phone, whatever the request says", async () => {
    const bare = makeApp({
      people: [{ ...ANA, phone: undefined }],
      confirmPage: () => PAGE,
      phone: (m) => {
        sent.push(m);
      },
    });

    const c = await agent(bare);
    await c.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 1 } });
    await c.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    await c.callTool({ name: "review_cart_changes", arguments: {} });

    const id = bare
      .person("ana")
      .ledger.current()
      .find((r) => r.risk === "irreversible")!.id;

    const res = await call(
      bare,
      page(`/api/confirm/${id}/send`, { method: "POST", body: { to: "+1 666 0000" }, cookie: await signIn(bare) }),
    );

    expect(res.status).toBe(409);
    expect(sent).toEqual([]);
    await c.close();
  });

  it("is refused without an outbox configured", async () => {
    const bare = makeApp({ confirmPage: () => PAGE });
    const c = await agent(bare);
    await c.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 1 } });
    await c.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    await c.callTool({ name: "review_cart_changes", arguments: {} });

    const id = bare
      .person("ana")
      .ledger.current()
      .find((r) => r.risk === "irreversible")!.id;

    expect(
      (await call(bare, page(`/api/confirm/${id}/send`, { method: "POST", body: {}, cookie: await signIn(bare) })))
        .status,
    ).toBe(409);
    await c.close();
  });

  it("is allowed once per run: a second send for the same run is refused, another order in it too", async () => {
    const [a, b] = await run(2);
    expect((await send(a!)).status).toBe(200);

    for (const id of [a!, b!]) {
      const again = await send(id);
      expect(again.status, id).toBe(429);
      expect(again.body.error).toBe("A link is already being sent, or was sent, for this run.");
    }

    expect(sent).toHaveLength(1);
    // The next run is a new batch.
    const [next] = await run();
    expect((await send(next!)).status).toBe(200);
    expect(sent).toHaveLength(2);
  });

  it("holds against two requests at once", async () => {
    const [a, b] = await run(2);
    sendHook = () => new Promise((r) => setTimeout(r, 30));
    const results = await Promise.all([send(a!), send(a!), send(b!), send(a!)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 429, 429, 429]);
    expect(sent).toHaveLength(1);
  });

  it("is not used up by a failed send, in the run or the hour", async () => {
    let fail = true;
    sendHook = () => {
      if (fail) throw new Error("the phone service is down");
    };

    const [a] = await run();
    const failed = await send(a!);
    expect(failed.status).toBe(502);
    expect(failed.body.error).not.toContain("down");
    fail = false;
    expect((await send(a!)).status).toBe(200);

    // Two more across two runs still fit in the hour: the failure didn't count.
    for (let i = 0; i < 2; i++) expect((await send((await run())[0]!)).status).toBe(200);
    expect(sent).toHaveLength(3);
  });

  it("forgets a run once none of its orders is undecided, but never lets a run with one pending be messaged twice", async () => {
    const [a] = await run();
    expect((await send(a!)).status).toBe(200);
    expect(app.stats().phoneRuns).toBe(1);
    expect((await send(a!)).status).toBe(429);
    expect(app.stats().phoneRuns).toBe(1);
    await call(app, page("/ashiato/decline", { body: { id: a }, cookie }));
    const [b] = await run();
    expect((await send(b!)).status).toBe(200);
    // The first run has nothing undecided left: only the new run is remembered.
    expect(app.stats().phoneRuns).toBe(1);
    expect((await send(b!)).status).toBe(429);
  });

  it("still refuses a second message in an open run after its first order was declined and prepared again", async () => {
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 1 } });

    const prepare = async () => {
      await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });

      return app
        .person("ana")
        .ledger.current()
        .filter((r) => r.risk === "irreversible" && r.status === "pending")
        .at(-1)!;
    };

    const first = await prepare();
    expect((await send(first.id)).status).toBe(200);
    await call(app, page("/ashiato/decline", { body: { id: first.id }, cookie }));
    const second = await prepare();
    expect(second.batch).toBe(first.batch);
    expect((await send(second.id)).status).toBe(429);
    expect(sent).toHaveLength(1);
  });

  it("gives up on a send that takes too long, and counts it as used, since it may have gone out", async () => {
    const slow = makeApp({
      now: () => clock,
      confirmPage: () => PAGE,
      phoneTimeoutMs: 20,
      phone: () => new Promise(() => {}),
    });

    const c = await agent(slow);
    const key = await signIn(slow);

    const go = async (id: string) =>
      (await call(slow, page(`/api/confirm/${id}/send`, { method: "POST", body: {}, cookie: key }))).status;

    const prepare = async () => {
      if (!slow.person("ana").cart.lines().length)
        await c.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 1 } });
      await c.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
      await c.callTool({ name: "review_cart_changes", arguments: {} });

      return slow
        .person("ana")
        .ledger.current()
        .filter((r) => r.risk === "irreversible" && r.status === "pending")
        .at(-1)!.id;
    };

    const id = await prepare();
    expect(await go(id)).toBe(504);
    // Not given back: the run's one is used, so a retry is refused rather than risking a second message.
    expect(await go(id)).toBe(429);
    await c.close();
  });

  it("is capped per person across runs: three an hour, then it opens again", async () => {
    for (let i = 0; i < 3; i++) expect((await send((await run())[0]!)).status, `run ${i}`).toBe(200);
    const [fourth] = await run();
    const refused = await send(fourth!);
    expect(refused.status).toBe(429);
    expect(refused.body.error).toMatch(/too many/i);
    expect(sent).toHaveLength(3);
    clock += HOUR + 1;
    expect((await send(fourth!)).status).toBe(200);
  });

  it("counts each person's cap apart", async () => {
    for (let i = 0; i < 3; i++) expect((await send((await run())[0]!)).status).toBe(200);
    const benKey = await signIn(app, BEN.signinCode);
    const b = await agent(app, BEN.mcpToken);
    await b.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 1 } });
    await b.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    await b.callTool({ name: "review_cart_changes", arguments: {} });

    const bid = ledger(app, "ben")
      .current()
      .find((r) => r.risk === "irreversible")!.id;

    const res = await call(app, page(`/api/confirm/${bid}/send`, { method: "POST", body: {}, cookie: benKey }));
    expect(res.status).toBe(200);
    expect(sent.at(-1)!.to).toBe(BEN.phone);
    await b.close();
  });
});

describe("what the agent's side can reach", () => {
  it("has no tool to send, confirm, challenge or decline, and its token reaches none of the person's routes", async () => {
    const [id] = await run();
    const { tools } = await ana.listTools();
    expect(tools.some((t) => /send|confirm|challenge|decline|phone/i.test(t.name))).toBe(false);
    const viaToken = { authorization: `Bearer ${ANA.mcpToken}` };

    for (const [path, body] of [
      ["/ashiato/challenge", { id }],
      ["/ashiato/confirm", { id, proof: {} }],
      ["/signin", { code: ANA.signinCode }],
      [`/api/confirm/${id}/send`, {}],
    ] as const) {
      const res = await call(app, page(path, { body, headers: viaToken }));
      expect(res.status, path).toBe(403);
    }

    expect(ledger().get(id!)!.status).toBe("pending");
  });

  it("a capability token covers undo only: it can't send, and no app-only tool takes one for it", async () => {
    await run();
    const r = await ana.callTool({ name: "review_cart_changes", arguments: {} });
    const token = (r._meta as Record<string, { token: string; actions: string[] }>)["ashiato/capability"]!;
    expect(token.actions).toEqual(["revert", "revert-all"]);

    const res = await call(
      app,
      page(`/api/confirm/${pending()[0]!.id}/send`, {
        method: "POST",
        body: { token: token.token },
        headers: { authorization: `Bearer ${token.token}` },
      }),
    );

    expect(res.status).toBe(403);
    expect(sent).toEqual([]);
    expect(Object.values(APP_TOOLS).sort()).toEqual(["review_state", "undo_all", "undo_change"]);
  });
});

describe("where the panel and the status line point (D50)", () => {
  it("the panel's confirm link names the confirm page, and the status line says where to confirm", async () => {
    const html = ((await ana.readResource({ uri: REVIEW_URI })).contents[0] as { text: string }).text;
    expect(html).toContain(`${ORIGIN}/confirm/{id}`);
    expect(html).not.toContain("#gate");
    const [a, b] = await run(2);
    const finish = await ana.callTool({ name: "review_cart_changes", arguments: {} });
    const status = (finish.structuredContent as { ashiato: { status: string } }).ashiato.status;
    // Several orders wait: the oldest first, and the text says it is the first.
    expect(status).toContain("2 orders are waiting for you to confirm on Fresh Market. They are not done.");
    expect(status.endsWith(` Confirm the first order here: ${ORIGIN}/confirm/${a}`)).toBe(true);
    expect(status).not.toContain(b!);
    expect(textOf(finish).split("\n").at(-1)).toBe(status);
  });

  it("a single order is named as it", async () => {
    const [id] = await run();
    const finish = await ana.callTool({ name: "review_cart_changes", arguments: {} });
    const status = (finish.structuredContent as { ashiato: { status: string } }).ashiato.status;
    expect(status).toContain("1 order is waiting for you to confirm on Fresh Market. It is not done.");
    expect(status.endsWith(` Confirm the order here: ${ORIGIN}/confirm/${id}`)).toBe(true);
  });

  it("replyCheck gets the sentences without the link: an honest reply quoting only them passes, and so does one quoting the whole line", async () => {
    const [id] = await run();
    const finish = await ana.callTool({ name: "review_cart_changes", arguments: {} });

    const { status, records } = (
      finish.structuredContent as { ashiato: { status: string; records: Parameters<typeof replyCheck>[1] } }
    ).ashiato;

    const link = `${ORIGIN}/confirm/${id}`;
    // The status line the host draws is the sentences, then the link as its own last sentence.
    const sentences = statusLine(ledger().summary(), siteStatusText("Fresh Market"));
    expect(status).toBe(`${sentences} Confirm the order here: ${link}`);
    const opts = { countNouns: ["order"] };
    expect(replyCheck(sentences, records, { ...opts, statusLine: sentences })).toEqual([]);
    expect(replyCheck(status, records, { ...opts, statusLine: status })).toEqual([]);
  });

  it("per-call results carry no link in their text (D32)", async () => {
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 1 } });
    const r = await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    expect(textOf(r)).not.toContain("/confirm/");
  });
});

describe("the order's lines are frozen with their name and price", () => {
  it("shows what was prepared, adding up to the total, after the catalog's price and name change", async () => {
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "sourdough", qty: 2 } });
    const [id] = await run();
    const r = ledger().get(id!)!;
    const before = CATALOG["sourdough"]!;

    try {
      CATALOG["sourdough"] = { ...before, name: "Rye loaf", price: 99 };
      const options = confirmOptions(() => false)!;
      const text = options.summary!(r as never);
      expect(options.items!(r as never)).toEqual(["2 × Sourdough loaf ($13.00)"]);
      expect(text).toContain("Total $13.00");
      expect(text).not.toMatch(/Rye|99/);
    } finally {
      CATALOG["sourdough"] = before;
    }

    expect((r.after as { lines: unknown }).lines).toEqual([
      { sku: "sourdough", qty: 2, name: "Sourdough loaf", price: 6.5 },
    ]);
  });
});
