import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import { APP_TOOLS, CAPABILITY_META, REVIEW_MIME, REVIEW_URI, statusLine } from "@ashiato/mcp-app";
import type { Capability, ReviewView } from "@ashiato/mcp-app";
import type { App } from "../src/app.ts";
import { siteStatusText } from "../src/mcp.ts";
import { ANA, BEN, ORIGIN, agent, call, makeApp, page, signIn, textOf } from "./helpers.ts";

type Result = Awaited<ReturnType<Client["callTool"]>>;

const capOf = (r: Result) =>
  (r._meta as Record<string, unknown> | undefined)?.[CAPABILITY_META] as Capability | undefined;

const viewOf = (r: Result) => (r.structuredContent as { ashiato: ReviewView }).ashiato;

let app: App;
let ana: Client;

beforeEach(async () => {
  app = makeApp();
  ana = await agent(app);
});

afterEach(async () => {
  await ana.close();
  vi.useRealTimers();
});

/** The grocery story's agent half: a read, two adds, a flagged substitute, a quantity change, an order. */
async function shop(c: Client = ana) {
  const results: Result[] = [];

  const go = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name, arguments: args });
    results.push(r);

    return r;
  };

  await go("get_order_history", { limit: 3 });
  await go("add_to_cart", { sku: "sourdough", qty: 1 });
  await go("add_to_cart", { sku: "eggs", qty: 1 });
  await go("substitute_item", { want: "oat-milk", use: "almond-milk", qty: 2 });
  await go("set_quantity", { sku: "eggs", qty: 2 });
  await go("place_order", { delivery: "sat-9-11" });

  return results;
}

const appTool = (c: Client, name: string, args: Record<string, unknown>) => c.callTool({ name, arguments: args });

const idOf = (app: App, summary: string) =>
  app
    .person("ana")
    .ledger.current()
    .find((r) => r.summary === summary)!.id;

describe("tools", () => {
  it("has no confirm, decline or keep tool; undo, Undo all and review_state are app-only", async () => {
    const { tools } = await ana.listTools();
    const names = tools.map((t) => t.name);
    expect(names.filter((n) => /confirm|decline|approve|challenge|keep/i.test(n))).toEqual([]);

    // Calling it anyway gets nothing.
    const kept = await ana
      .callTool({ name: "keep_change", arguments: { token: "x", id: "y" } })
      .catch((e: Error) => ({ isError: true, content: [{ type: "text", text: e.message }] }));

    expect(kept.isError).toBe(true);

    const vis = (n: string) =>
      (tools.find((t) => t.name === n)!._meta as { ui?: { visibility?: string[] } }).ui?.visibility;

    for (const n of Object.values(APP_TOOLS)) expect(vis(n), n).toEqual(["app"]);

    for (const n of [
      "get_order_history",
      "add_to_cart",
      "substitute_item",
      "set_quantity",
      "remove_from_cart",
      "place_order",
      "review_cart_changes",
    ]) {
      expect(vis(n), n).toEqual(["model"]);
      // One panel per run: only the finish tool asks the host to draw it.
      expect((tools.find((t) => t.name === n)!._meta as { ui: { resourceUri?: string } }).ui.resourceUri, n).toBe(
        n === "review_cart_changes" ? REVIEW_URI : undefined,
      );
    }
  });

  it("passes the bridge's annotations through: place_order is destructive, reads are read-only (D53)", async () => {
    const { tools } = await ana.listTools();
    const ann = (n: string) => tools.find((t) => t.name === n)!.annotations ?? {};
    expect(ann("place_order")).toMatchObject({ destructiveHint: true });
    expect(ann("place_order").readOnlyHint).not.toBe(true);

    for (const n of ["get_order_history", "review_cart_changes"])
      expect(ann(n), n).toMatchObject({ readOnlyHint: true });

    for (const n of ["add_to_cart", "substitute_item", "set_quantity", "place_order"])
      expect(ann(n).readOnlyHint, n).not.toBe(true);
    // add_to_cart only adds a new line (it refuses one already in the cart); the others keep MCP's default.
    expect(ann("add_to_cart")).toMatchObject({ destructiveHint: false });

    for (const n of ["substitute_item", "set_quantity", "remove_from_cart"])
      expect(ann(n).destructiveHint, n).toBeUndefined();

    // Only MCP's hint names go out; WebMCP's consequentialHint is not an MCP annotation.
    for (const t of tools)
      expect(
        Object.keys(t.annotations ?? {}).filter(
          (k) => !["title", "readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"].includes(k),
        ),
        t.name,
      ).toEqual([]);
  });

  it("serves the panel as ui://ashiato/review with the MCP App MIME type", async () => {
    const r = await ana.readResource({ uri: REVIEW_URI });
    const c = r.contents[0] as { mimeType: string; text: string };
    expect(c.mimeType).toBe(REVIEW_MIME);
    expect(c.text).toContain("<ashi-review");
    expect(c.text).toContain(`${ORIGIN}/confirm/{id}`);
  });

  it("every tool result has meaningful text content", async () => {
    const results = await shop();
    const cap = capOf(results[1]!)!;
    results.push(await appTool(ana, APP_TOOLS.state, { token: cap.token }));
    results.push(await appTool(ana, APP_TOOLS.revert, { token: cap.token, id: idOf(app, "Added Sourdough loaf") }));
    results.push(await ana.callTool({ name: "review_cart_changes", arguments: {} }));

    for (const r of results) expect(textOf(r).trim().length, JSON.stringify(r.content)).toBeGreaterThan(8);
    expect(textOf(results[5]!)).toMatch(/Do not report this as done/);
  });

  it("every agent-tool result repeats its text in structuredContent, first, for hosts that give the model only that", async () => {
    const results = await shop();
    results.push(await ana.callTool({ name: "add_to_cart", arguments: { sku: "greek-yogurt", qty: 1 } }));
    results.push(await ana.callTool({ name: "review_cart_changes", arguments: {} }));

    for (const r of results) {
      const sc = r.structuredContent as { text: string[] };
      expect(Object.keys(sc)[0]).toBe("text");
      expect(sc.text).toEqual((r.content as { text: string }[]).map((c) => c.text));
    }

    expect(results[0]!.structuredContent).toMatchObject({
      text: [expect.stringMatching(/past orders found: sourdough/)],
    });
    expect((results.at(-2)!.structuredContent as { text: string[] }).text.join(" ")).toMatch(/Valid product ids/);
    expect((results.at(-1)!.structuredContent as { text: string[] }).text.at(-1)).toMatch(/waiting for you to confirm/);
  });

  it("structuredContent holds only default export() records: no before, after or refs", async () => {
    const results = await shop();

    for (const r of results) {
      for (const rec of viewOf(r).records) {
        expect(Object.keys(rec)).not.toContain("before");
        expect(Object.keys(rec)).not.toContain("after");
        expect(Object.keys(rec)).not.toContain("refs");
        expect(rec.actor.operator).toBeUndefined();
      }
    }

    expect(viewOf(results.at(-1)!).summary.pending).toBe(1);
  });

  it("every view says protocol 0.1 (docs/PROTOCOL.md)", async () => {
    const results = await shop();
    const cap = capOf(results[1]!)!;
    results.push(await appTool(ana, APP_TOOLS.state, { token: cap.token }));
    results.push(await appTool(ana, APP_TOOLS.revert, { token: cap.token, id: idOf(app, "Added Sourdough loaf") }));

    for (const r of results) expect(viewOf(r).protocol, JSON.stringify(r.content)).toBe("0.1");
  });

  it("every agent-tool result carries the status line in structuredContent.ashiato.status; only the finish tool adds it as text (D52, D32)", async () => {
    const results = await shop();
    results.push(await ana.callTool({ name: "review_cart_changes", arguments: {} }));

    for (const r of results) {
      const view = viewOf(r);
      const first = view.records.find((r) => r.risk === "irreversible" && r.status === "pending");
      expect(view.status).toBe(
        statusLine(view.summary, siteStatusText("Fresh Market")) +
          (first ? ` Confirm the order here: ${ORIGIN}/confirm/${first.id}` : ""),
      );
    }

    // D32: each call's text stays its own line. Only the finish tool's text ends with the status line,
    // so a host without UI hears it once per run.
    const lines = (r: Result) => r.content as { type: string; text: string }[];

    for (const r of results.slice(0, -1)) expect(lines(r).map((l) => l.text)).not.toContain(viewOf(r).status);
    const finish = results.at(-1)!;
    expect(lines(finish).at(-1)).toEqual({ type: "text", text: viewOf(finish).status });
    expect(lines(finish).length).toBeGreaterThan(1);
    // The status line ends with where to confirm (D50): the confirm page of the waiting order.
    const order = viewOf(finish).records.find((r) => r.risk === "irreversible")!;
    expect(viewOf(finish).status).toBe(
      `1 order is waiting for you to confirm on Fresh Market. It is not done. 4 changes applied. You can undo any of them. 1 flagged for you to check. Confirm the order here: ${ORIGIN}/confirm/${order.id}`,
    );
    // The panel's view after an undo carries it too; the undo declined the run's order (D45).
    const cap = capOf(results.at(-1)!)!;
    const undone = await appTool(ana, APP_TOOLS.revert, { token: cap.token, id: idOf(app, "Added Sourdough loaf") });
    expect(viewOf(undone).status).toBe(
      "3 changes applied. You can undo any of them. 1 flagged for you to check. 1 change undone. 1 action declined. It did not happen.",
    );
  });

  it("the token is only in _meta: never in structuredContent, text content or any app-tool result", async () => {
    const results = await shop();
    const tokens = results.map((r) => capOf(r)!.token);
    expect(tokens.every(Boolean)).toBe(true);
    const cap = capOf(results.at(-1)!)!;

    const appResults = [
      await appTool(ana, APP_TOOLS.state, { token: cap.token }),
      await appTool(ana, APP_TOOLS.revert, { token: cap.token, id: idOf(app, "Added Sourdough loaf") }),
      await appTool(ana, APP_TOOLS.revertAll, { token: cap.token }),
      await appTool(ana, APP_TOOLS.revert, { token: "wrong", id: "x" }),
    ];

    for (const r of [...results, ...appResults]) {
      const visible = JSON.stringify({ content: r.content, structuredContent: r.structuredContent });

      for (const t of tokens) expect(visible).not.toContain(t);
    }

    for (const r of appResults) expect(JSON.stringify(r)).not.toMatch(new RegExp(tokens.join("|")));
  });
});

describe("runs (D42)", () => {
  it("a run starts on the first call and ends on review_cart_changes, with one summary", async () => {
    const ledger = app.person("ana").ledger;
    const ends: unknown[] = [];
    ledger.addEventListener("batchend", (e) => ends.push((e as CustomEvent).detail));
    expect(ledger.batch).toBeNull();
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    expect(ledger.batch!.running).toBe(true);
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "coffee", qty: 1 } });
    const done = await ana.callTool({ name: "review_cart_changes", arguments: {} });
    expect(ledger.batch!.running).toBe(false);
    expect(ends).toHaveLength(1);
    expect(textOf(done)).toMatch(/^2 change/);
  });

  it("a run ends after idleMs with no calls", async () => {
    await ana.close();
    app = makeApp({ idleMs: 150 });
    ana = await agent(app);
    const ledger = app.person("ana").ledger;
    let ends = 0;
    ledger.addEventListener("batchend", () => ends++);
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    expect(ledger.batch!.running).toBe(true);
    await vi.waitFor(() => expect(ledger.batch!.running).toBe(false), { timeout: 2000 });
    expect(ends).toBe(1);
  });
});

describe("the capability token (D34)", () => {
  it("the token allows undo and Undo all only, and they act on this person's ledger", async () => {
    const results = await shop();
    const cap = capOf(results.at(-1)!)!;
    expect(cap.actions).toEqual(["revert", "revert-all"]);
    const bread = idOf(app, "Added Sourdough loaf");
    const undone = await appTool(ana, APP_TOOLS.revert, { token: cap.token, id: bread });
    expect((undone.structuredContent as { result: unknown }).result).toEqual({ ok: true });
    expect(viewOf(undone).records.find((r) => r.id === bread)!.status).toBe("reverted");
    expect(app.person("ana").cart.line("sourdough")).toBeUndefined();
    // A replay of the same token within its expiry is accepted (and the ledger refuses the second undo itself).
    const again = await appTool(ana, APP_TOOLS.revert, { token: cap.token, id: bread });
    expect((again.structuredContent as { result: { ok: boolean } }).result.ok).toBe(false);
    expect(app.person("ben").ledger.batch).toBeNull();
  });

  it("logs each agent call, whether the undo token went out, and each panel call with its outcome", async () => {
    const lines: string[] = [];
    const logged = makeApp({ log: (m) => lines.push(m) });
    const c = await agent(logged);
    const results = await shop(c);
    const cap = capOf(results.at(-1)!)!;
    await appTool(c, APP_TOOLS.state, { token: cap.token });
    await appTool(c, APP_TOOLS.revertAll, { token: "not-a-token" });
    await c.close();
    const mcp = lines.filter((l) => l.startsWith("[mcp] "));
    expect(mcp[0]).toBe("[mcp] agent called get_order_history (undo token sent in _meta)");
    expect(mcp).toContain("[mcp] agent called place_order (undo token sent in _meta)");
    expect(mcp.at(-2)).toBe("[mcp] panel called read: ok");
    expect(mcp.at(-1)).toMatch(/^\[mcp\] panel called revert-all: refused \(.+\)$/);
  });

  it("an out-of-stock product can't be added: the agent is told to substitute (finding K)", async () => {
    const r = await ana.callTool({ name: "add_to_cart", arguments: { sku: "oat-milk", qty: 1 } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Oat milk is out of stock\. Use substitute_item/);
    expect(app.person("ana").cart.line("oat-milk")).toBeUndefined();
  });

  it("an in-stock product can't be substituted: the agent is told to add it", async () => {
    const r = await ana.callTool({
      name: "substitute_item",
      arguments: { want: "sourdough", use: "eggs", qty: 1 },
    });

    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Sourdough loaf is in stock\. Use add_to_cart/);
    expect(app.person("ana").cart.line("eggs")).toBeUndefined();
  });

  it("remove_from_cart takes a line out, and the person's undo puts it back as it was (finding L)", async () => {
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "coffee", qty: 2 } });
    const r = await ana.callTool({ name: "remove_from_cart", arguments: { sku: "coffee" } });
    expect(r.isError).toBeFalsy();
    expect(app.person("ana").cart.line("coffee")).toBeUndefined();

    const rec = app
      .person("ana")
      .ledger.current()
      .find((x) => x.summary === "Removed Coffee beans, medium")!;

    expect(rec.beforeText).toBe("2 × bag");
    expect((await app.person("ana").ledger.revert(rec.id)).ok).toBe(true);
    expect(app.person("ana").cart.line("coffee")).toEqual({ sku: "coffee", qty: 2 });
    const again = await ana.callTool({ name: "remove_from_cart", arguments: { sku: "bananas" } });
    expect(textOf(again)).toMatch(/Bananas is not in the cart/);
  });

  it("an order cancelled by the person's undo is worded as cancelled, not declined (finding J)", async () => {
    const { orderDeclinedNote, ORDER_CANCELLED_OUTCOME } = await import("@ashiato/example-grocery/order-guard");
    await shop();
    const ledger = app.person("ana").ledger;
    expect((await ledger.revert(idOf(app, "Added Sourdough loaf"))).ok).toBe(true);
    await Promise.resolve();
    const records = ledger.current();
    const order = records.find((x) => x.action === "order.place")!;
    expect(order.status).toBe("declined");
    expect(orderDeclinedNote(order, records)).toBe(ORDER_CANCELLED_OUTCOME);
    // Declined with nothing undone in its run: the person's own decline.
    expect(
      orderDeclinedNote(
        order,
        records.filter((x) => x.status !== "reverted"),
      ),
    ).toBe("You declined this.");
  });

  it("refuses without a token, with an unknown one, and with an expired one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const results = await shop();
    const cap = capOf(results.at(-1)!)!;
    const bread = idOf(app, "Added Sourdough loaf");
    const noToken = await ana.callTool({ name: APP_TOOLS.revert, arguments: { id: bread } });
    expect(noToken.isError).toBe(true);
    const unknown = await appTool(ana, APP_TOOLS.revert, { token: "not-a-token", id: bread });
    expect(unknown.isError).toBe(true);
    expect(unknown.structuredContent).toEqual({ capability: "refused" });
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);

    for (const [name, args] of [
      [APP_TOOLS.revert, { id: bread }],
      [APP_TOOLS.revertAll, {}],
      [APP_TOOLS.state, {}],
    ] as const) {
      const r = await appTool(ana, name, { token: cap.token, ...args });
      expect(r.isError, name).toBe(true);
      expect(textOf(r)).toMatch(/site/);
      // Marked, so the panel drops the token and goes read-only.
      expect(r.structuredContent).toEqual({ capability: "refused" });
    }

    expect(app.person("ana").ledger.get(bread)!.status).toBe("applied");
  });

  it("refuses a token for another person", async () => {
    const results = await shop();
    const cap = capOf(results.at(-1)!)!;
    const ben = await agent(app, BEN.mcpToken);
    await ben.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    const benBananas = app.person("ben").ledger.current()[0]!.id;
    // Ana's token, sent by Ben's client: refused, for Ana's records and Ben's.
    expect((await appTool(ben, APP_TOOLS.revert, { token: cap.token, id: benBananas })).isError).toBe(true);
    expect(
      (await appTool(ben, APP_TOOLS.revert, { token: cap.token, id: idOf(app, "Added Sourdough loaf") })).isError,
    ).toBe(true);
    expect((await appTool(ben, APP_TOOLS.revertAll, { token: cap.token })).isError).toBe(true);
    expect(app.person("ben").ledger.get(benBananas)!.status).toBe("applied");
    await ben.close();
  });

  it("refuses an action the token doesn't allow", async () => {
    // A token scoped to undo only, issued the way the server issues every token.
    await shop();
    const ledger = app.person("ana").ledger;
    const caps = (await import("../src/capability.ts")).capabilities({ ttlMs: 60_000 });
    const undoOnly = caps.issue("ana", ledger.batch!.id, ["revert"]);
    expect(caps.check(undoOnly.token, "ana", "revert").ok).toBe(true);
    expect(caps.check(undoOnly.token, "ana", "revert-all").ok).toBe(false);
    expect(caps.check(undoOnly.token, "ana", "keep" as never).ok).toBe(false);
    expect(caps.check(undoOnly.token, "ben", "revert").ok).toBe(false);
  });

  it("refuses a record of an earlier batch, and undo_all touches only the token's batch", async () => {
    const ledger = app.person("ana").ledger;
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    const first = await ana.callTool({ name: "review_cart_changes", arguments: {} });
    const firstCap = capOf(first)!;
    const firstOrder = ledger.current().find((r) => r.risk === "irreversible")!;
    const bananas = viewOf(first).records.find((r) => r.summary === "Added Bananas")!;
    // Second run: a new batch, a new token. Its cart change cancels the first run's order (D45, finding M).
    const r2 = await ana.callTool({ name: "add_to_cart", arguments: { sku: "coffee", qty: 1 } });
    await ana.callTool({ name: "review_cart_changes", arguments: {} });
    const cap2 = capOf(r2)!;
    expect(cap2.batch).not.toBe(firstCap.batch);
    // The second run's token can't reach the first run's records.
    const refused = await appTool(ana, APP_TOOLS.revert, { token: cap2.token, id: bananas.id });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/isn't part of this review/);
    // Undo all with the second token reverts only the second run.
    const all = await appTool(ana, APP_TOOLS.revertAll, { token: cap2.token });
    expect((all.structuredContent as { result: unknown }).result).toEqual({ ok: true, reverted: 1 });
    expect(ledger.get(bananas.id)!.status).toBe("applied");
    expect(ledger.get(firstOrder.id)!.status).toBe("declined");
  });
});

describe("code lockout and sign-in rate limit", () => {
  const signin = (a: App, code: string) => call(a, page("/signin", { body: { code } }));

  it("five wrong tries lock sign-in even with a code fixed by env, until the lockout passes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    for (let i = 0; i < 5; i++) expect((await signin(app, `guess-${i}`)).status).toBe(403);
    const locked = await signin(app, ANA.signinCode);
    expect(locked.status).toBe(429);
    expect(locked.headers.get("set-cookie")).toBeNull();
    vi.setSystemTime(Date.now() + 15 * 60_000 + 1);
    expect((await signin(app, ANA.signinCode)).status).toBe(200);
  });

  it("wrong guesses don't rotate a printed code: it still works once the lockout passes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const lines: string[] = [];
    const a = makeApp({ people: [{ ...ANA, signinCode: undefined }], log: (m) => lines.push(m) });
    const code = /Sign-in code for Ana: (\w+)/.exec(lines.join("\n"))![1]!;

    for (let i = 0; i < 7; i++) await signin(a, `guess-${i}`);
    expect(lines.filter((l) => l.startsWith("  Sign-in code for Ana"))).toHaveLength(1);
    expect((await signin(a, code)).status).toBe(429);
    vi.setSystemTime(Date.now() + 15 * 60_000 + 1);
    expect((await signin(a, code)).status).toBe(200);
  });

  it("the enrolment code locks the same way", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cookie = await signIn(app);
    const enrol = (code: string) => call(app, page("/api/passkey/register-options", { body: { code }, cookie }));

    for (let i = 0; i < 5; i++) expect((await enrol(`guess-${i}`)).status).toBe(403);
    expect((await enrol(ANA.enrolCode)).status).toBe(429);
  });

  it("rate-limits /signin: past 10 requests a minute, even right ones are refused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = makeApp();

    for (let i = 0; i < 10; i++) expect((await signin(a, i % 2 ? ANA.signinCode : BEN.signinCode)).status).toBe(200);
    expect((await signin(a, ANA.signinCode)).status).toBe(429);
    vi.setSystemTime(Date.now() + 60_001);
    expect((await signin(a, ANA.signinCode)).status).toBe(200);
  });
});

describe("person routes and the cookie gate (D33)", () => {
  it("sign-in needs the terminal code, and issues an HttpOnly, SameSite=Strict cookie", async () => {
    const wrong = await call(app, page("/signin", { body: { code: "guess" } }));
    expect(wrong.status).toBe(403);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    const ok = await call(app, page("/signin", { body: { code: ANA.signinCode } }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/^ashi_mcp_site=[\w-]{20,}; Path=\/; HttpOnly; SameSite=Strict$/);
  });

  it("a printed code is one-time when it isn't fixed", async () => {
    const lines: string[] = [];
    const a = makeApp({ people: [{ ...ANA, signinCode: undefined }], log: (m) => lines.push(m) });
    const code = /Sign-in code for Ana: (\w+)/.exec(lines.join("\n"))![1]!;
    expect((await call(a, page("/signin", { body: { code } }))).status).toBe(200);
    expect((await call(a, page("/signin", { body: { code } }))).status).toBe(403);
  });

  it("any request with an Authorization header is refused on sign-in, enrolment and every /ashiato route", async () => {
    const cookie = await signIn(app);
    const auth = { authorization: `Bearer ${ANA.mcpToken}` };

    const reqs = [
      page("/signin", { body: { code: ANA.signinCode }, headers: auth }),
      page("/api/passkey/register-options", { body: { code: ANA.enrolCode }, cookie, headers: auth }),
      page("/api/passkey/register", { body: { response: {} }, cookie, headers: auth }),
      page("/api/cart", { cookie, headers: auth }),
      page("/api/session", { cookie, headers: auth }),
      page("/ashiato/state", { cookie, headers: auth }),
      page("/ashiato/events", { cookie, headers: auth }),
      ...["revert", "revert-all", "keep", "decline", "challenge", "confirm"].map((r) =>
        page(`/ashiato/${r}`, { body: { id: "x" }, cookie, headers: auth }),
      ),
    ];

    for (const req of reqs) expect((await call(app, req)).status, req.url).toBe(403);
  });

  it("the MCP bearer token alone is refused on /ashiato person routes", async () => {
    await shop();

    const mcpOnly = (path: string, body?: unknown) =>
      new Request(`${ORIGIN}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          authorization: `Bearer ${ANA.mcpToken}`,
          "x-ashiato": "1",
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

    const order = app
      .person("ana")
      .ledger.current()
      .find((r) => r.risk === "irreversible")!;

    for (const req of [
      mcpOnly("/ashiato/state"),
      mcpOnly("/ashiato/challenge", { id: order.id }),
      mcpOnly("/ashiato/revert-all", {}),
    ]) {
      expect((await call(app, req)).status, req.url).toBe(403);
    }

    // And without it, no cookie means no ledger either.
    expect((await call(app, page("/ashiato/state"))).status).toBe(403);
  });

  it("/mcp ignores cookies: a signed-in cookie without the bearer gets nothing", async () => {
    const cookie = await signIn(app);

    const res = await call(
      app,
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );

    expect(res.status).toBe(401);

    // A wrong bearer, with the cookie, also gets nothing.
    const wrong = await call(
      app,
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: { cookie, authorization: "Bearer nope", "content-type": "application/json" },
        body: "{}",
      }),
    );

    expect(wrong.status).toBe(401);
  });

  it("/mcp refuses a browser page on another origin even with the token", async () => {
    const res = await call(
      app,
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${ANA.mcpToken}`,
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );

    expect(res.status).toBe(403);
  });

  it("person routes refuse cross-site requests and missing sessions", async () => {
    expect((await call(app, page("/api/cart"))).status).toBe(401);
    const cookie = await signIn(app);
    expect((await call(app, page("/api/cart", { cookie, headers: { "sec-fetch-site": "cross-site" } }))).status).toBe(
      403,
    );
    expect((await call(app, page("/api/cart", { cookie, headers: { origin: "https://evil.example" } }))).status).toBe(
      403,
    );
    expect((await call(app, page("/api/cart", { cookie }))).status).toBe(200);
  });

  it("two people get separate ledgers, carts and sessions", async () => {
    const ben = await agent(app, BEN.mcpToken);
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    await ben.callTool({ name: "add_to_cart", arguments: { sku: "coffee", qty: 1 } });
    expect(app.person("ana").ledger).not.toBe(app.person("ben").ledger);
    expect(
      app
        .person("ana")
        .ledger.current()
        .map((r) => r.summary),
    ).toEqual(["Added Bananas"]);
    expect(
      app
        .person("ben")
        .ledger.current()
        .map((r) => r.summary),
    ).toEqual(["Added Coffee beans, medium"]);
    const anaCookie = await signIn(app, ANA.signinCode);
    const benCookie = await signIn(app, BEN.signinCode);

    const state = async (cookie: string) =>
      (await (await call(app, page("/ashiato/state", { cookie }))).json()) as { records: { summary: string }[] };

    expect((await state(anaCookie)).records.map((r) => r.summary)).toEqual(["Added Bananas"]);
    expect((await state(benCookie)).records.map((r) => r.summary)).toEqual(["Added Coffee beans, medium"]);

    const cart = async (cookie: string) =>
      (await (await call(app, page("/api/cart", { cookie }))).json()) as { lines: { sku: string }[] };

    expect((await cart(anaCookie)).lines.map((l) => l.sku)).toEqual(["bananas"]);
    expect((await cart(benCookie)).lines.map((l) => l.sku)).toEqual(["coffee"]);
    await ben.close();
  });

  it("the site page's undo through /ashiato is seen by the panel's next review_state", async () => {
    const results = await shop();
    const cap = capOf(results.at(-1)!)!;
    const cookie = await signIn(app);
    const bread = idOf(app, "Added Sourdough loaf");
    const res = await call(app, page("/ashiato/revert", { body: { id: bread }, cookie }));
    expect(((await res.json()) as { result: unknown }).result).toEqual({ ok: true });
    const state = await appTool(ana, APP_TOOLS.state, { token: cap.token });
    expect(viewOf(state).records.find((r) => r.id === bread)!.status).toBe("reverted");
  });
});
