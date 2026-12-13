import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import type { Challenge } from "@ashiato/core";
import type { App } from "../src/app.ts";
import { webauthnChallenge } from "../src/passkey.ts";
import { CATALOG } from "../src/store.ts";
import { softAuthenticator } from "./authenticator.ts";
import { ANA, ORIGIN, agent, call, makeApp, page, signIn } from "./helpers.ts";

let app: App;
let ana: Client;
let cookie: string;
let key: ReturnType<typeof softAuthenticator>;

beforeEach(async () => {
  app = makeApp();
  ana = await agent(app);
  cookie = await signIn(app);
  key = softAuthenticator({ origin: ORIGIN, rpId: "localhost" });
});

afterEach(async () => {
  await ana.close();
});

const post = async (path: string, body: unknown) => {
  const res = await call(app, page(path, { body, cookie }));

  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

async function enrol(code = ANA.enrolCode) {
  const opts = await post("/api/passkey/register-options", { code });

  if (opts.status !== 200) return opts;

  return post("/api/passkey/register", { response: key.register(opts.body.challenge as string) });
}

async function orderRun() {
  await ana.callTool({ name: "add_to_cart", arguments: { sku: "sourdough", qty: 1 } });
  await ana.callTool({ name: "add_to_cart", arguments: { sku: "eggs", qty: 2 } });
  await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
  await ana.callTool({ name: "review_cart_changes", arguments: {} });

  return app
    .person("ana")
    .ledger.current()
    .find((r) => r.risk === "irreversible")!;
}

const challenge = async (id: string) => {
  const r = await post("/ashiato/challenge", { id });

  return (r.body.result as { challenge: Challenge }).challenge;
};

const confirm = async (id: string, proof: unknown) =>
  (await post("/ashiato/confirm", { id, proof })).body.result as { ok: boolean; reason?: string };

describe("enrolment", () => {
  it("needs the terminal code", async () => {
    expect((await enrol("wrong")).status).toBe(403);
    expect(app.person("ana").passkeys.credentials.size).toBe(0);
    expect((await enrol()).status).toBe(200);
    expect(app.person("ana").passkeys.credentials.size).toBe(1);
  });

  it("needs a signed-in session", async () => {
    const res = await call(app, page("/api/passkey/register-options", { body: { code: ANA.enrolCode } }));
    expect(res.status).toBe(401);
  });

  it("is never open while a run is going, at either step", async () => {
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    expect((await post("/api/passkey/register-options", { code: ANA.enrolCode })).status).toBe(409);
    await ana.callTool({ name: "review_cart_changes", arguments: {} });
    const opts = await post("/api/passkey/register-options", { code: ANA.enrolCode });
    expect(opts.status).toBe(200);
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "coffee", qty: 1 } });
    expect(
      (await post("/api/passkey/register", { response: key.register(opts.body.challenge as string) })).status,
    ).toBe(409);
    expect(app.person("ana").passkeys.credentials.size).toBe(0);
  });

  it("refuses a registration without user verification, or for another origin", async () => {
    for (const bad of [{ uv: false }, { origin: "https://evil.example" }, { rpId: "evil.example" }]) {
      const opts = await post("/api/passkey/register-options", { code: ANA.enrolCode });
      expect(
        (await post("/api/passkey/register", { response: key.register(opts.body.challenge as string, bad) })).status,
        JSON.stringify(bad),
      ).toBe(403);
    }

    expect(app.person("ana").passkeys.credentials.size).toBe(0);
  });
});

describe("confirm on the server ledger (D36)", () => {
  beforeEach(async () => {
    expect((await enrol()).status).toBe(200);
  });

  it("the WebAuthn challenge is the ledger's own nonce, and a good assertion places exactly the frozen lines, once", async () => {
    const order = await orderRun();
    const c = await challenge(order.id);
    expect(c.recordId).toBe(order.id);
    expect(await confirm(order.id, key.assert(webauthnChallenge(c.nonce)))).toEqual({ ok: true });
    const placed = [...app.person("ana").cart.placed.values()];
    expect(placed).toHaveLength(1);
    expect(placed[0]!.recordId).toBe(order.id);
    expect(placed[0]!.lines).toEqual([
      { sku: "sourdough", qty: 1, name: "Sourdough loaf", price: 6.5 },
      { sku: "eggs", qty: 2, name: "Free-range eggs", price: 5.99 },
    ]);
    expect(app.person("ana").ledger.get(order.id)!.status).toBe("confirmed");
    expect(app.person("ana").cart.lines()).toEqual([]);
    // Again, with a fresh challenge and assertion: refused, and nothing placed twice.
    const again = await post("/ashiato/challenge", { id: order.id });
    expect((again.body.result as { ok: boolean }).ok).toBe(false);
    expect(app.person("ana").cart.placed.size).toBe(1);
  });

  it("places the name and price frozen when the order was prepared, even if the catalog changed before the person confirmed", async () => {
    const order = await orderRun();
    const sourdough = CATALOG["sourdough"]!;

    try {
      CATALOG["sourdough"] = { ...sourdough, name: "Rye loaf", price: 99 };
      const c = await challenge(order.id);
      expect(await confirm(order.id, key.assert(webauthnChallenge(c.nonce)))).toEqual({ ok: true });
    } finally {
      CATALOG["sourdough"] = sourdough;
    }

    const [placed] = [...app.person("ana").cart.placed.values()];
    expect(placed!.lines).toEqual([
      { sku: "sourdough", qty: 1, name: "Sourdough loaf", price: 6.5 },
      { sku: "eggs", qty: 2, name: "Free-range eggs", price: 5.99 },
    ]);
    expect(placed!.total).toBe(18.48);
  });

  it("refuses a forged proof", async () => {
    const order = await orderRun();
    const c = await challenge(order.id);
    const forged = key.assert(webauthnChallenge(c.nonce));
    forged.response.signature = Buffer.from("not a signature").toString("base64url");

    for (const proof of [forged, { token: "trust me" }, "assertion-signed-by-the-person", null]) {
      await challenge(order.id);
      expect((await confirm(order.id, proof)).ok, JSON.stringify(proof)).toBe(false);
    }

    expect(app.person("ana").ledger.get(order.id)!.status).toBe("pending");
    expect(app.person("ana").cart.placed.size).toBe(0);
  });

  it("refuses a replay: an assertion over a used nonce, with or without a new challenge", async () => {
    const order = await orderRun();
    const c1 = await challenge(order.id);
    const used = key.assert(webauthnChallenge(c1.nonce), { origin: "https://evil.example" }); // refused, uses c1 up
    expect((await confirm(order.id, used)).ok).toBe(false);
    const good = key.assert(webauthnChallenge(c1.nonce));
    // c1 is gone: no challenge at all now.
    expect((await confirm(order.id, good)).ok).toBe(false);
    // A new challenge has a new nonce: the old assertion doesn't match it.
    await challenge(order.id);
    expect((await confirm(order.id, good)).ok).toBe(false);
    expect(app.person("ana").cart.placed.size).toBe(0);
  });

  it("refuses an assertion made for another record", async () => {
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "sourdough", qty: 1 } });
    await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    await ana.callTool({ name: "review_cart_changes", arguments: {} });

    const [a, b] = app
      .person("ana")
      .ledger.current()
      .filter((r) => r.risk === "irreversible");

    await challenge(a!.id);
    const cb = await challenge(b!.id);
    expect((await confirm(a!.id, key.assert(webauthnChallenge(cb.nonce)))).ok).toBe(false);
    expect(app.person("ana").ledger.get(a!.id)!.status).toBe("pending");
  });

  it("refuses a wrong origin, a wrong RP ID, no user verification, a create-type ceremony and an unknown passkey", async () => {
    const order = await orderRun();
    const other = softAuthenticator({ origin: ORIGIN, rpId: "localhost" });

    const cases: [string, (n: string) => unknown][] = [
      ["origin", (n) => key.assert(n, { origin: "http://localhost:9999" })],
      ["rp id", (n) => key.assert(n, { rpId: "example.com" })],
      ["no uv", (n) => key.assert(n, { uv: false })],
      ["type", (n) => key.assert(n, { type: "webauthn.create" })],
      ["unknown key", (n) => other.assert(n)],
    ];

    for (const [name, make] of cases) {
      const c = await challenge(order.id);
      expect((await confirm(order.id, make(webauthnChallenge(c.nonce)))).ok, name).toBe(false);
    }

    expect(app.person("ana").ledger.get(order.id)!.status).toBe("pending");
    expect(app.person("ana").cart.placed.size).toBe(0);
  });

  it("refuses a signature counter that didn't move on (a cloned key)", async () => {
    const order = await orderRun();
    const c1 = await challenge(order.id);
    // A refused attempt with a high counter, then one that goes back.
    expect((await confirm(order.id, key.assert(webauthnChallenge(c1.nonce), { counter: 10, uv: false }))).ok).toBe(
      false,
    );
    const c2 = await challenge(order.id);
    expect((await confirm(order.id, key.assert(webauthnChallenge(c2.nonce), { counter: 5 }))).ok).toBe(true);
    // Placed; a second order with a counter going back is refused.
    await ana.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    await ana.callTool({ name: "place_order", arguments: { delivery: "sat-9-11" } });
    await ana.callTool({ name: "review_cart_changes", arguments: {} });

    const next = app
      .person("ana")
      .ledger.current()
      .find((r) => r.risk === "irreversible" && r.status === "pending")!;

    const c3 = await challenge(next.id);
    expect((await confirm(next.id, key.assert(webauthnChallenge(c3.nonce), { counter: 3 }))).ok).toBe(false);
  });

  it("the MCP agent has no route to confirm: no tool, and /ashiato refuses its token", async () => {
    const order = await orderRun();
    const { tools } = await ana.listTools();
    expect(tools.some((t) => /confirm|challenge|decline/.test(t.name))).toBe(false);

    for (const route of ["confirm", "challenge", "decline"]) {
      const res = await call(
        app,
        new Request(`${ORIGIN}/ashiato/${route}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${ANA.mcpToken}`,
            "content-type": "application/json",
            "x-ashiato": "1",
            "sec-fetch-site": "same-origin",
          },
          body: JSON.stringify({ id: order.id, proof: {} }),
        }),
      );

      expect(res.status, route).toBe(403);
    }

    expect(app.person("ana").ledger.get(order.id)!.status).toBe("pending");
  });

  it("the person's decline declines the order, with no passkey and nothing placed", async () => {
    const order = await orderRun();
    const res = await post("/ashiato/decline", { id: order.id });
    expect(res.body.result).toEqual({ ok: true });
    expect(app.person("ana").ledger.get(order.id)!.status).toBe("declined");
    expect(app.person("ana").cart.placed.size).toBe(0);
  });
});
