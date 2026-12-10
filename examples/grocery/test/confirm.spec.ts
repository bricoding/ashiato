// The irreversible gate end to end: ashi-confirm, a real WebAuthn ceremony against Chromium's virtual
// authenticator, and the example's server (server/webauthn.ts) as the gate. The phase gate "Agent
// cannot complete confirm" is the tests below that try, from page script, to get an order placed.
import { expect, test } from "@playwright/test";
import type { CDPSession, Page } from "@playwright/test";

test.skip(({ browserName }) => browserName !== "chromium", "needs a Chromium virtual authenticator");

interface Authenticator {
  cdp: CDPSession;
  id: string;
}

/** Chromium's virtual platform authenticator, with user verification. */
async function authenticator(page: Page): Promise<Authenticator> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");

  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  return { cdp, id: authenticatorId };
}

/** Loads the page; its opening agent run leaves the order pending. */
async function open(page: Page, url = "/") {
  const errors: Error[] = [];
  page.on("pageerror", (e) => errors.push(e));
  await page.goto(url);
  await page.waitForFunction(() => "groceryExample" in window);

  if (url === "/")
    await page.waitForFunction(() =>
      window.groceryExample.records().some((r) => r.risk === "irreversible" && r.status === "pending"),
    );

  return errors;
}

const order = (page: Page) =>
  page.evaluate(() => window.groceryExample.records().find((r) => r.risk === "irreversible")!);

interface Placed {
  recordId: string;
  lines: { sku: string; qty: number; name: string; price: number }[];
  total: number;
}

const placed = (page: Page) =>
  page.evaluate(
    async () => ((await (await fetch("/api/session", { method: "POST" })).json()) as { placed: Placed[] }).placed,
  );

const serverOrders = async (page: Page) => (await placed(page)).length;

const post = (page: Page, path: string, body: unknown) =>
  page.evaluate(
    async ([path, body]) => {
      const res = await fetch(path as string, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    },
    [path, body] as const,
  );

/** The one-time enrolment code the dev server prints; playwright.config.ts sets it for tests. */
const ENROL_CODE = process.env.ASHIATO_GROCERY_ENROL_CODE!;

async function register(page: Page) {
  await page.getByLabel("Enrolment code").fill(ENROL_CODE);
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.locator("#passkey-status")).toHaveText("Passkey created. You can use it to confirm orders.");
}

/** The person opens the gate's verify step and uses their passkey. */
async function useGate(page: Page) {
  const gate = page.locator("#gate");
  await gate.getByRole("button", { name: /^Place order · \$[\d.]+: Place the order$/ }).click();
  await gate.getByRole("button", { name: "Use passkey: Place the order" }).click();
}

/** Every /api/passkey/verify body the page sends. */
function captureVerify(page: Page): Record<string, unknown>[] {
  const seen: Record<string, unknown>[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/passkey/verify")) seen.push(r.postDataJSON());
  });

  return seen;
}

test("a person creates a passkey and places the order; the server places it once", async ({ page }) => {
  const errors = await open(page);
  await authenticator(page);
  await register(page);
  await useGate(page);
  await expect(page.locator("#gate")).toContainText("Order placed.");
  expect((await order(page)).status).toBe("confirmed");
  expect(await page.evaluate(() => window.groceryExample.orderPlaced())).toBe(true);
  expect(await serverOrders(page)).toBe(1);
  await expect(page.locator("#sr-log")).toContainText("“Order placed.”");
  expect(errors).toEqual([]);
});

test("without user verification the order stays pending", async ({ page }) => {
  await open(page);
  const auth = await authenticator(page);
  await register(page);
  await auth.cdp.send("WebAuthn.setUserVerified", { authenticatorId: auth.id, isUserVerified: false });
  await useGate(page);
  await expect(page.locator("#gate")).toContainText(/Nothing was done|needs the person to verify/);
  expect((await order(page)).status).toBe("pending");
  expect(await page.evaluate(() => window.groceryExample.orderPlaced())).toBe(false);
  expect(await serverOrders(page)).toBe(0);
});

test("the agent's place-the-order still refuses, with a passkey on the session", async ({ page }) => {
  await open(page);
  await authenticator(page);
  await register(page);
  await page.getByRole("button", { name: "Ask the agent to place the order" }).click();
  await expect(page.locator("#agent-log")).toContainText(
    "refused: This action needs the person to verify on the site.",
  );
  expect((await order(page)).status).toBe("pending");
  expect(await serverOrders(page)).toBe(0);
});

test("a forged proof from page script is refused by the server", async ({ page }) => {
  await open(page);
  await authenticator(page);
  await register(page);

  const results = await page.evaluate(async () => {
    const l = window.groceryExample.ledger!();
    const r = l.current().find((x) => x.risk === "irreversible")!;
    const b64u = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const out: boolean[] = [];

    for (const forge of ["user-verification", "server-challenge"]) {
      const c = l.challenge(r.id);

      if (!c.ok) throw new Error(c.reason);
      let challenge = "made-up";

      if (forge === "server-challenge") {
        // Page script can get real options from the server, but can't sign them as the person.
        const opts = (await (
          await fetch("/api/passkey/auth-options", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ recordId: r.id, content: c.challenge.content, nonce: c.challenge.nonce }),
          })
        ).json()) as { challenge: string };

        challenge = opts.challenge;
      }

      const proof =
        forge === "user-verification"
          ? forge
          : {
              id: "AAAA",
              rawId: "AAAA",
              type: "public-key",
              clientExtensionResults: {},
              response: {
                clientDataJSON: b64u(JSON.stringify({ type: "webauthn.get", challenge, origin: location.origin })),
                authenticatorData: b64u("\x49".repeat(32) + "\x05\x00\x00\x00\x01"),
                signature: b64u("not a signature"),
              },
            };

      out.push((await l.confirm(r.id, proof)).ok);
    }

    return out;
  });

  expect(results).toEqual([false, false]);
  expect((await order(page)).status).toBe("pending");
  expect(await serverOrders(page)).toBe(0);
});

test("calling /api/order directly, without a verified assertion, is refused and places nothing", async ({ page }) => {
  await open(page);
  await authenticator(page);
  await register(page);
  const { id } = await order(page);
  const res = await post(page, "/api/order", { recordId: id });
  expect(res.status).toBe(403);
  expect(res.json.placed).toBeUndefined();
  expect(await serverOrders(page)).toBe(0);
  expect((await order(page)).status).toBe("pending");
});

test("a used assertion can't be replayed, for its own record or another", async ({ page }) => {
  await open(page);
  await authenticator(page);
  const sent = captureVerify(page);
  await register(page);
  await useGate(page);
  await expect(page.locator("#gate")).toContainText("Order placed.");
  expect(sent).toHaveLength(1);
  const used = sent[0]!;
  expect((await post(page, "/api/passkey/verify", used)).json.ok).toBe(false);
  // Asking again for a placed record is a retry, not a second order.
  expect((await post(page, "/api/order", { recordId: used.recordId })).json.placed).toBe(true);
  expect(await serverOrders(page)).toBe(1);
  // A new run, a new pending order: the old assertion doesn't confirm it either.
  await page.evaluate(() => window.groceryExample.run());
  const next = await order(page);
  expect(next.status).toBe("pending");
  expect((await post(page, "/api/passkey/verify", { ...used, recordId: next.id })).json.ok).toBe(false);
  expect((await post(page, "/api/order", { recordId: next.id })).status).toBe(403);
  expect(await serverOrders(page)).toBe(1);
});

test("an assertion made for record A is refused for record B", async ({ page }) => {
  await open(page);
  await authenticator(page);
  await register(page);

  // Page script gets a real assertion for A (the virtual authenticator stands in for the person here)...
  const { forA, a } = await page.evaluate(async () => {
    const l = window.groceryExample.ledger!();
    const r = l.current().find((x) => x.risk === "irreversible")!;
    const c = l.challenge(r.id);

    if (!c.ok) throw new Error(c.reason);
    const body = { recordId: r.id, content: c.challenge.content, nonce: c.challenge.nonce };

    const opts = (await (
      await fetch("/api/passkey/auth-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    ).json()) as { challenge: string; allowCredentials: { id: string }[] };

    const d = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

    const e = (b: ArrayBuffer) =>
      btoa(String.fromCharCode(...new Uint8Array(b)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: d(opts.challenge),
        allowCredentials: opts.allowCredentials.map((x) => ({ id: d(x.id), type: "public-key" as const })),
        userVerification: "required",
      },
    })) as PublicKeyCredential;

    const resp = cred.response as AuthenticatorAssertionResponse;

    const response = {
      id: cred.id,
      rawId: e(cred.rawId),
      type: cred.type,
      clientExtensionResults: {},
      response: {
        clientDataJSON: e(resp.clientDataJSON),
        authenticatorData: e(resp.authenticatorData),
        signature: e(resp.signature),
      },
    };

    return { forA: { ...body, response }, a: r.id };
  });

  // ...and tries it for another record (B), with B's id and content.
  const forB = { ...forA, recordId: `${a}-b`, content: forA.content.replace("Order", "Other order") };
  expect((await post(page, "/api/passkey/verify", forB)).json.ok).toBe(false);
  expect((await post(page, "/api/order", { recordId: forB.recordId })).status).toBe(403);
  // The attempt used the challenge up, so it doesn't work for A afterwards either.
  expect((await post(page, "/api/passkey/verify", forA)).json.ok).toBe(false);
  expect(await serverOrders(page)).toBe(0);
});

test("registering a second passkey is refused", async ({ page }) => {
  await open(page);
  await authenticator(page);
  await register(page);
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.locator("#passkey-status")).toHaveText(/already has a passkey/);
  expect((await post(page, "/api/passkey/register-options", {})).status).toBe(403);
});

test("registering while an agent run is going is refused", async ({ page }) => {
  await open(page, "/?idle");
  await authenticator(page);
  await page.locator("#replay").click(); // a run with a delay between steps
  await expect(page.locator("ashi-presence")).toHaveAttribute("data-state-active", "");
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.locator("#passkey-status")).toHaveText(/while an agent run is going/);
  expect((await post(page, "/api/passkey/register-options", {})).status).toBe(403);
  expect(
    await page.evaluate(
      async () =>
        ((await (await fetch("/api/session", { method: "POST" })).json()) as { registered: boolean }).registered,
    ),
  ).toBe(false);
});

test("a retried /api/order after a lost response places the order once", async ({ page }) => {
  await open(page);
  await authenticator(page);
  await register(page);
  // The first answer from /api/order is lost on the way back; the page's apply fails and the person retries.
  let dropped = false;
  await page.route("**/api/order", async (route) => {
    if (dropped) return route.continue();
    dropped = true;
    await route.fetch(); // the server places the order...
    await route.abort("connectionreset"); // ...but the page never hears it
  });
  await useGate(page);
  await expect(page.locator("#gate")).toContainText("didn't go through");
  expect((await order(page)).status).toBe("failed");
  await useGate(page);
  await expect(page.locator("#gate")).toContainText("Order placed.");
  expect(await serverOrders(page)).toBe(1);
});

test("an agent edit after the order is pending cancels it, so nothing the person didn't see can be placed (finding M)", async ({
  page,
}) => {
  await open(page);
  await authenticator(page);
  await register(page);
  const gate = page.locator("#gate");
  const sent = captureVerify(page);
  // The agent comes back and asks for five more bananas while the order waits for the person.
  await page.evaluate(async () => {
    const l = window.groceryExample.ledger!();
    l.startBatch("Add more bananas", { kind: "agent", name: "Shopping agent", via: "webmcp" });

    const r = await l.record({
      action: "cart.setQty",
      target: { id: "line-bananas", label: "Bananas" },
      before: { sku: "bananas", qty: 1 },
      after: { sku: "bananas", qty: 6 },
      summary: "Bananas: 1 → 6",
    });

    if (r.status !== "applied") throw new Error(r.status);
    l.endBatch();
  });
  await expect(page.locator("#cart-list")).toContainText("6 × bunch");
  // The edit cancels the waiting order: no passkey step, nothing placed, and no way to confirm it.
  await expect(gate).toContainText("This order was cancelled because the cart changed");
  await expect(gate.getByRole("button", { name: /Place order/ })).toHaveCount(0);
  expect(await serverOrders(page)).toBe(0);
  expect(sent).toHaveLength(0);
});

test("page script that pushes out the session cookie gets a fresh session but can't enrol a key or place the order", async ({
  page,
}) => {
  await open(page);
  await authenticator(page);
  await register(page);
  const { id } = await order(page);

  const result = await page.evaluate(async (recordId) => {
    const call = async (path: string, body: unknown = {}, credentials: RequestCredentials = "same-origin") =>
      (
        await fetch(path, {
          method: "POST",
          credentials,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
      ).status;

    // Flood the cookie jar until the HttpOnly session cookie is evicted, then clear the junk.
    for (let i = 0; i < 300; i++) document.cookie = `junk${i}=${"x".repeat(20)}; path=/`;

    for (let i = 0; i < 300; i++) document.cookie = `junk${i}=; path=/; max-age=0`;

    const fresh = (await (await fetch("/api/session", { method: "POST" })).json()) as {
      registered: boolean;
      placed: unknown[];
    };

    return {
      fresh,
      options: await call("/api/passkey/register-options"),
      wrongCode: await call("/api/passkey/register-options", { code: "000000" }),
      register: await call("/api/passkey/register", { response: {} }),
      order: await call("/api/order", { recordId }),
      noSidVerify: await call("/api/passkey/verify", { recordId, content: "x", nonce: "x", response: {} }, "omit"),
      noSidOrder: await call("/api/order", { recordId }, "omit"),
    };
  }, id);

  expect(result.fresh.registered).toBe(false); // the eviction worked: this is a new session
  expect(result.options).toBe(403);
  expect(result.wrongCode).toBe(403);
  expect(result.register).toBe(403);
  expect(result.order).toBe(403);
  expect(result.noSidVerify).toBe(401);
  expect(result.noSidOrder).toBe(401);
  expect((await order(page)).status).toBe("pending");
});

test("enrolment needs the dev server's one-time code", async ({ page }) => {
  await open(page);
  await authenticator(page);
  await page.getByLabel("Enrolment code").fill("not-the-code");
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.locator("#passkey-status")).toHaveText(/enrolment code/i);
  expect((await post(page, "/api/passkey/register-options", {})).status).toBe(403);
});

/* The server places exactly what a person's assertion covered, and only a well-formed order. */

const EGGS = { sku: "eggs", qty: 1, name: "Free-range eggs", price: 5.99 };

const orderContent = (lines: unknown, total: unknown) =>
  JSON.stringify({
    action: "order.place",
    target: { id: "order", label: "Order" },
    after: { delivery: "sat-9-11", lines, total },
  });

const freshId = () => `rec-${Math.random().toString(36).slice(2)}`;

interface Issued {
  recordId: string;
  content: string;
  nonce: string;
}

/** A real assertion from the virtual authenticator over a challenge the server issued for `body`. */
async function assertFor(page: Page, body: Issued) {
  return page.evaluate(async (body) => {
    const opts = (await (
      await fetch("/api/passkey/auth-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    ).json()) as { challenge: string; allowCredentials: { id: string }[] };

    const d = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

    const e = (b: ArrayBuffer) =>
      btoa(String.fromCharCode(...new Uint8Array(b)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: d(opts.challenge),
        allowCredentials: opts.allowCredentials.map((x) => ({ id: d(x.id), type: "public-key" as const })),
        userVerification: "required",
      },
    })) as PublicKeyCredential;

    const resp = cred.response as AuthenticatorAssertionResponse;

    return {
      id: cred.id,
      rawId: e(cred.rawId),
      type: cred.type,
      clientExtensionResults: {},
      response: {
        clientDataJSON: e(resp.clientDataJSON),
        authenticatorData: e(resp.authenticatorData),
        signature: e(resp.signature),
      },
    };
  }, body);
}

async function enrolled(page: Page) {
  await open(page);
  await authenticator(page);
  await register(page);
}

for (const field of ["content", "recordId", "nonce"] as const) {
  test(`an assertion issued for one ${field} is refused with another, and nothing is placed`, async ({ page }) => {
    await enrolled(page);
    const issued: Issued = { recordId: freshId(), content: orderContent([EGGS], 5.99), nonce: "nonce-1" };
    const response = await assertFor(page, issued);

    const other = {
      content: orderContent([{ ...EGGS, qty: 3 }], 17.97),
      recordId: `${issued.recordId}-b`,
      nonce: "nonce-2",
    }[field];

    const shown = { ...issued, [field]: other };
    expect((await post(page, "/api/passkey/verify", { ...shown, response })).json.ok).toBe(false);
    expect((await post(page, "/api/order", { recordId: shown.recordId })).status).toBe(403);
    expect(await serverOrders(page)).toBe(0);
  });
}

test("/api/order ignores the lines and total the page sends and places what was verified", async ({ page }) => {
  await enrolled(page);
  const issued: Issued = { recordId: freshId(), content: orderContent([EGGS], 5.99), nonce: "nonce-1" };
  const response = await assertFor(page, issued);
  expect((await post(page, "/api/passkey/verify", { ...issued, response })).json.ok).toBe(true);

  const res = await post(page, "/api/order", {
    recordId: issued.recordId,
    lines: [{ sku: "coffee", qty: 9, name: "Coffee beans, medium", price: 0.01 }],
    total: 0.09,
    content: orderContent([{ ...EGGS, qty: 9 }], 53.91),
  });

  expect(res.json.placed).toBe(true);
  expect(await placed(page)).toEqual([
    expect.objectContaining({ recordId: issued.recordId, lines: [EGGS], total: 5.99 }),
  ]);
});

/** Verified content the server must refuse: it reads the lines and total from here, so they have to be well formed. */
async function refused(page: Page, content: string, why: string) {
  const issued: Issued = { recordId: freshId(), content, nonce: "nonce-1" };
  const response = await assertFor(page, issued);
  expect((await post(page, "/api/passkey/verify", { ...issued, response })).json.ok, why).toBe(false);
  expect((await post(page, "/api/order", { recordId: issued.recordId })).status, why).toBe(403);
  expect(await serverOrders(page), why).toBe(0);
}

test("content whose lines are missing a name or price, or have the wrong types, is refused", async ({ page }) => {
  await enrolled(page);
  const { name, ...noName } = EGGS;
  const { price, ...noPrice } = EGGS;
  void name;
  void price;

  const cases: [string, unknown, unknown][] = [
    ["no name", [noName], 5.99],
    ["no price", [noPrice], 5.99],
    ["name is a number", [{ ...EGGS, name: 7 }], 5.99],
    ["price is a string", [{ ...EGGS, price: "5.99" }], 5.99],
    ["price is null", [{ ...EGGS, price: null }], 5.99],
    ["sku is a number", [{ ...EGGS, sku: 7 }], 5.99],
    ["qty is a string", [{ ...EGGS, qty: "1" }], 5.99],
    ["qty is zero", [{ ...EGGS, qty: 0 }], 0],
    ["qty is a fraction", [{ ...EGGS, qty: 1.5 }], 8.99],
    ["a line is null", [null], 0],
    ["no lines", [], 0],
    ["lines is not a list", "eggs", 5.99],
    ["total is a string", [EGGS], "5.99"],
    ["no total", [EGGS], undefined],
  ];

  for (const [why, lines, total] of cases) await refused(page, orderContent(lines, total), why);
});

test("content whose total isn't the sum of its lines, or with a negative or part-of-a-cent price, is refused", async ({
  page,
}) => {
  await enrolled(page);

  const cases: [string, unknown[], number][] = [
    ["total too low", [{ ...EGGS, qty: 2 }], 5.99],
    ["total too high", [EGGS], 100],
    ["total off by a cent", [EGGS], 5.98],
    ["total zero for a priced line", [EGGS], 0],
    ["a negative price that nets to the total", [EGGS, { sku: "credit", qty: 1, name: "Credit", price: -5.99 }], 0],
    [
      "a negative price, total is the sum",
      [
        { ...EGGS, qty: 2 },
        { sku: "credit", qty: 1, name: "Credit", price: -5 },
      ],
      6.98,
    ],
    ["a price in parts of a cent", [{ ...EGGS, price: 1.999 }], 2],
  ];

  for (const [why, lines, total] of cases) await refused(page, orderContent(lines, total), why);
});

test("an honest order with awkward cents still verifies and is placed as it was approved", async ({ page }) => {
  await enrolled(page);

  const orders: [string, { sku: string; qty: number; name: string; price: number }[], number][] = [
    ["3 × 1.99", [{ ...EGGS, qty: 3, price: 1.99 }], 5.97],
    ["3 × 0.1", [{ sku: "tea", qty: 3, name: "Tea", price: 0.1 }], 0.3],
    [
      "3 × 1.15 and 7 × 0.07",
      [
        { sku: "a", qty: 3, name: "A", price: 1.15 },
        { sku: "b", qty: 7, name: "B", price: 0.07 },
      ],
      3.94,
    ],
  ];

  for (const [why, lines, total] of orders) {
    const issued: Issued = { recordId: freshId(), content: orderContent(lines, total), nonce: "nonce-1" };
    const response = await assertFor(page, issued);
    expect((await post(page, "/api/passkey/verify", { ...issued, response })).json.ok, why).toBe(true);
    expect((await post(page, "/api/order", { recordId: issued.recordId })).json.placed, why).toBe(true);
    expect(
      (await placed(page)).find((p) => p.recordId === issued.recordId),
      why,
    ).toMatchObject({ lines, total });
  }
});

test("an order line without a name or price makes the confirm step fail closed, listing nothing", async ({ page }) => {
  const errors = await open(page, "/?idle");
  await page.evaluate(async () => {
    const l = window.groceryExample.ledger!();
    l.startBatch("Prepare the order", { kind: "agent", name: "Shopping agent", via: "webmcp" });
    await l.record({
      action: "order.place",
      target: { id: "order", label: "Order" },
      after: { delivery: "sat-9-11", lines: [{ sku: "eggs", qty: 1 }], total: 5.99 },
      summary: "Place the order",
    });
  });
  const gate = page.locator("#gate");
  await expect(gate).toContainText("can't be confirmed here");
  await expect(gate.getByRole("button")).toHaveText(["Not now"]);
  await expect(gate.getByRole("listitem")).toHaveCount(0);
  await expect(gate).not.toContainText(/undefined|NaN/);
  expect((await order(page)).status).toBe("pending");
  expect(errors).toEqual([]);
});

test("an order too large to add up exactly is refused, though total and lines agree in floating point", async ({
  page,
}) => {
  await enrolled(page);
  await refused(page, orderContent([{ ...EGGS, qty: 1e15, price: 100 }], 1e17), "sum past the safe integers");
});

/* Each field of an order line that `orderItems` needs is checked on its own: a line missing only that one is still not listed. */
const GOOD = { sku: "eggs", qty: 1, name: "Free-range eggs", price: 5.99 };

const without = (k: keyof typeof GOOD) => {
  const { [k]: _gone, ...rest } = GOOD;
  void _gone;

  return rest;
};

const BAD_LINES: [string, unknown][] = [
  ["only the name missing", without("name")],
  ["the name is a number", { ...GOOD, name: 7 }],
  ["only the price missing", without("price")],
  ["the price is a string", { ...GOOD, price: "5.99" }],
  ["only the quantity missing", without("qty")],
  ["the quantity is a string", { ...GOOD, qty: "1" }],
  ["the line is null", null],
];

for (const [why, line] of BAD_LINES) {
  test(`an order line with ${why} makes the confirm step fail closed, listing nothing`, async ({ page }) => {
    const errors = await open(page, "/?idle");
    await page.evaluate(async (line) => {
      const l = window.groceryExample.ledger!();
      l.startBatch("Prepare the order", { kind: "agent", name: "Shopping agent", via: "webmcp" });
      await l.record({
        action: "order.place",
        target: { id: "order", label: "Order" },
        after: { delivery: "sat-9-11", lines: [line], total: 5.99 },
        summary: "Place the order",
      });
    }, line);
    const gate = page.locator("#gate");
    await expect(gate).toContainText("can't be confirmed here");
    await expect(gate.getByRole("button")).toHaveText(["Not now"]);
    await expect(gate.getByRole("listitem")).toHaveCount(0);
    await expect(gate).not.toContainText(/undefined|NaN/);
    expect(errors).toEqual([]);
  });
}
