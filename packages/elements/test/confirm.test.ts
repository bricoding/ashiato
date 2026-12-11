import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Ledger } from "@ashiato/core";
import type { Challenge, ChangeRecord } from "@ashiato/core";
import { connect } from "../src/index.js";
import { serializeAssertion } from "../src/on-hold.js";
import type { ConfirmOptions, ConnectOptions, PasskeyRequestOptions } from "../src/index.js";
import { add, agent, mount, order, proxyOf, tick } from "./helpers.js";

/* A stand-in for the site's server: it issues its own WebAuthn challenge bound to { recordId, content },
   single use, and accepts only an assertion over that challenge with user verification. */
const b64u = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const utf8 = (s: string) => new TextEncoder().encode(s);

interface Issued {
  recordId: string;
  content: string;
  nonce: string;
}

let issued: Map<string, Issued>;
let passkeyCalls: { challenge: Challenge; record: ChangeRecord }[];
let applyFails: boolean;
let applied: string[];
let applyGate: Promise<void> | undefined;

function serverVerify({
  record,
  challenge,
  proof,
}: {
  record: ChangeRecord;
  challenge: Challenge;
  proof: unknown;
}): boolean {
  const p = proof as { response?: { clientDataJSON?: string; authenticatorData?: string } } | null;

  if (!p?.response?.clientDataJSON || !p.response.authenticatorData) return false;
  let client: { type?: string; challenge?: string };

  try {
    client = JSON.parse(new TextDecoder().decode(fromB64u(p.response.clientDataJSON)));
  } catch {
    return false;
  }

  const want = client.challenge && issued.get(client.challenge);

  if (client.challenge) issued.delete(client.challenge); // used up, good or bad

  if (!want || client.type !== "webauthn.get") return false;
  const flags = fromB64u(p.response.authenticatorData)[32] ?? 0;
  const uv = (flags & 0x04) !== 0;

  return uv && want.recordId === record.id && want.content === challenge.content && want.nonce === challenge.nonce;
}

function shopLedger(): Ledger {
  let n = 0;
  const l = new Ledger({ newId: () => `c${++n}`, verify: serverVerify });
  const noop = () => {};

  l.register("cart.add", { risk: "reversible", creates: true, apply: noop, revert: noop });
  l.register("order.place", {
    risk: "irreversible",
    apply: (r) => {
      const run = () => {
        if (applyFails) throw new Error("Payment declined");
        applied.push(r.id);
      };

      return applyGate ? applyGate.then(run) : run();
    },
  });

  return l;
}

const passkey: ConfirmOptions["passkey"] = (challenge, record) => {
  passkeyCalls.push({ challenge, record });
  const server = b64u(crypto.getRandomValues(new Uint8Array(16)));
  issued.set(server, { recordId: record.id, content: challenge.content, nonce: challenge.nonce });

  return {
    challenge: server,
    rpId: location.hostname,
    timeout: 60_000,
    allowCredentials: [{ id: b64u(utf8("cred-1")), type: "public-key" }],
  };
};

/** A stubbed authenticator. `uv: false` leaves the user-verified flag off. */
function fakeCredential(publicKey: PublicKeyCredentialRequestOptions, uv = true) {
  const challenge = b64u(new Uint8Array(publicKey.challenge as ArrayBuffer | Uint8Array as ArrayBuffer));
  const authData = new Uint8Array(37);
  authData[32] = 0x01 | (uv ? 0x04 : 0);
  const buf = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

  return {
    id: b64u(utf8("cred-1")),
    rawId: buf(utf8("cred-1")),
    type: "public-key",
    authenticatorAttachment: "platform",
    getClientExtensionResults: () => ({}),
    response: {
      clientDataJSON: buf(utf8(JSON.stringify({ type: "webauthn.get", challenge, origin: location.origin }))),
      authenticatorData: buf(authData),
      signature: buf(utf8("sig")),
      userHandle: null,
    },
  };
}

let ledger: Ledger;
let off: () => void;
let heard: string[];
let get: ReturnType<typeof vi.fn>;
const onAnnounce = (e: Event) => heard.push((e as CustomEvent<string>).detail);

const use = (opts: ConnectOptions = {}) => {
  off?.();
  ledger = shopLedger();
  off = connect(ledger, { confirm: { passkey }, ...opts });

  return ledger;
};

beforeEach(() => {
  issued = new Map();
  passkeyCalls = [];
  applyFails = false;
  applied = [];
  applyGate = undefined;
  heard = [];
  get = vi.fn(async (o: CredentialRequestOptions) => fakeCredential(o.publicKey!));
  vi.spyOn(navigator.credentials, "get").mockImplementation(get as never);
  document.addEventListener("ashi-announce", onAnnounce);
  use();
});

afterEach(() => {
  off();
  vi.restoreAllMocks();
  document.removeEventListener("ashi-announce", onAnnounce);
  document.body.replaceChildren();
});

const confirmEl = (attrs = "") =>
  mount(`<button id="outside">Outside</button><ashi-confirm ${attrs}></ashi-confirm>`).querySelector(
    "ashi-confirm",
  ) as HTMLElement & { focus(): void };

const root = (el: HTMLElement) => el.shadowRoot!;
const text = (el: HTMLElement) => root(el).textContent!.replace(/\s+/g, " ").trim();
const visible = (e: Element) => !e.closest("[hidden]");
const controls = (el: HTMLElement) => [...root(el).querySelectorAll<HTMLButtonElement>("button")].filter(visible);
const names = (el: HTMLElement) => controls(el).map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim());

const button = (el: HTMLElement, name: RegExp) => {
  const b = controls(el).find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent!));
  expect(b, `button ${name} in ${names(el).join(" | ")}`).toBeDefined();

  return b!;
};

const focused = (el: HTMLElement) => root(el).activeElement as HTMLElement | null;
const STATES = ["pending", "verifying"] as const;

function states(el: Element): string[] {
  return STATES.filter((s) => {
    const on = el.matches(`:state(${s})`);
    expect(el.hasAttribute(`data-state-${s}`), `data-state-${s} mirrors :state(${s})`).toBe(on);

    return on;
  });
}

const status = (id: string) => ledger.get(id)!.status;
const settle = () => tick(10);

async function run(end = true) {
  ledger.startBatch("Reorder my usual groceries", agent);
  const eggs = await ledger.record(add("eggs", "Free-range eggs"));
  const o = await ledger.record(order);

  if (end) ledger.endBatch();

  return { eggs, o };
}

/** The person opens the verify step and uses their passkey. */
async function verifyAsPerson(el: HTMLElement) {
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
}

it("is hidden without an undecided irreversible record", async () => {
  const el = confirmEl();
  expect(el.hidden).toBe(true);
  ledger.startBatch("Reorder", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  expect(el.hidden).toBe(true);
  await ledger.record(order);
  expect(el.hidden).toBe(false);
  expect(text(el)).toContain("Place the order");
});

it("shows the record named by its record attribute", async () => {
  ledger.startBatch("Reorder", agent);
  const a = await ledger.record(order);

  const b = await ledger.record({
    ...order,
    target: { id: "order-2", label: "Second order" },
    summary: "Place the second order",
  });

  const el = confirmEl(`record="${b.id}"`);
  expect(text(el)).toContain("Place the second order");
  expect(text(el)).not.toContain("Place the order ");
  el.setAttribute("record", a.id);
  expect(text(el)).toContain("Place the order");
});

/* A standalone confirm page (D50): a record attribute that names nothing to confirm. */

it("with a record attribute naming an unknown record: text that says there's nothing to confirm, and no action", async () => {
  await run();
  const el = confirmEl('record="no-such-record"');
  expect(el.hidden).toBe(false);
  expect(text(el)).toContain("Nothing to confirm here");
  expect(controls(el)).toEqual([]);
  expect(states(el)).toEqual([]);
  expect(text(el)).not.toContain("Can't be undone");
});

it("with a record attribute, before its source has any state (a remote ledger still loading): hidden, never 'nothing to confirm'", async () => {
  const el = confirmEl('record="c2"');
  expect(el.hidden).toBe(true);
  expect(text(el)).not.toContain("Nothing to confirm here");
  const { o } = await run();
  el.setAttribute("record", o.id);
  expect(el.hidden).toBe(false);
  expect(text(el)).toContain("Place the order");
});

it("with a record attribute naming a reversible record: nothing to confirm either", async () => {
  const { eggs } = await run();
  const el = confirmEl(`record="${eggs.id}"`);
  expect(text(el)).toContain("Nothing to confirm here");
  expect(controls(el)).toEqual([]);
});

it("with a record attribute naming a decided record: its outcome as text, and no action", async () => {
  const { o } = await run();
  ledger.decline(o.id);
  const el = confirmEl(`record="${o.id}"`);
  expect(text(el)).toContain("You declined. Nothing was done");
  expect(controls(el)).toEqual([]);
  expect(states(el)).toEqual([]);
});

it("with a record attribute and an expired record: the outcome as text, and no action", async () => {
  let now = Date.now();
  off();
  let n = 0;
  ledger = new Ledger({ newId: () => `e${++n}`, now: () => now, verify: serverVerify });
  ledger.register("order.place", { risk: "irreversible", apply: () => {} });
  off = connect(ledger, { confirm: { passkey } });
  ledger.startBatch("Reorder", agent);
  const o = await ledger.record({ ...order, expiresAt: now + 1000 });
  ledger.endBatch();
  now += 2000;
  const el = confirmEl(`record="${o.id}"`);
  expect(text(el)).toContain("This expired before it was confirmed");
  expect(controls(el)).toEqual([]);
});

it("the nothing-to-confirm text is the site's", async () => {
  use({ confirm: { passkey, nothing: { title: "No order to approve", text: "Check your order history." } } });
  await run();
  const el = confirmEl('record="gone"');
  expect(text(el)).toContain("No order to approve");
  expect(text(el)).toContain("Check your order history.");
});

it("puts no focus on the action by default; the action opens the verify step and focus goes to its description", async () => {
  const el = confirmEl();
  const outside = document.getElementById("outside")!;
  outside.focus();
  await run();
  expect(document.activeElement).toBe(outside);
  expect(focused(el)).toBeNull();
  expect(root(el).querySelector('[part~="verify"]')).toBeNull();
  button(el, /^Confirm: Place the order$/).click();
  const step = root(el).querySelector<HTMLElement>('[part~="verify"]')!;
  expect(step).not.toBeNull();
  const f = focused(el)!;
  expect(f.tagName).not.toBe("BUTTON");
  expect(step.contains(f)).toBe(true);
  expect(f.textContent).toMatch(/Verify it's you/);
  expect(step.getAttribute("aria-describedby")).toBe(f.id);
  expect(get).not.toHaveBeenCalled();
});

it("verifies with challenge, the site's passkey options, credentials.get with user verification required, then confirm", async () => {
  const challenge = vi.spyOn(ledger, "challenge");
  const confirm = vi.spyOn(ledger, "confirm");
  const el = confirmEl();
  const { o } = await run();
  await verifyAsPerson(el);
  expect(challenge).toHaveBeenCalledWith(o.id);
  expect(passkeyCalls).toHaveLength(1);
  expect(passkeyCalls[0]!.record.id).toBe(o.id);
  const c = challenge.mock.results[0]!.value as { ok: true; challenge: Challenge };
  expect(passkeyCalls[0]!.challenge).toEqual(c.challenge);
  expect(get).toHaveBeenCalledTimes(1);
  const pk = (get.mock.calls[0]![0] as CredentialRequestOptions).publicKey!;
  expect(pk.userVerification).toBe("required");
  expect(pk.rpId).toBe(location.hostname);
  expect(pk.timeout).toBe(60_000);
  expect(pk.challenge).toBeInstanceOf(Uint8Array);
  expect(new TextDecoder().decode(pk.allowCredentials![0]!.id as Uint8Array)).toBe("cred-1");
  expect(confirm).toHaveBeenCalledTimes(1);
  const [id, proof] = confirm.mock.calls[0]!;
  expect(id).toBe(o.id);
  expect(proof).toEqual(serializeAssertion(await get.mock.results[0]!.value));
  expect(proof).toMatchObject({
    id: b64u(utf8("cred-1")),
    rawId: b64u(utf8("cred-1")),
    type: "public-key",
    response: { signature: b64u(utf8("sig")) },
  });
  expect(JSON.parse(JSON.stringify(proof))).toEqual(proof);
  expect(status(o.id)).toBe("confirmed");
  expect(applied).toEqual([o.id]);
  expect(heard).toEqual([]); // ashi-confirm says nothing itself; ashi-announcer speaks the human event
});

it("a cancelled ceremony leaves the record pending and shows the reason as text", async () => {
  get.mockImplementation(async () => {
    throw new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
  });
  const el = confirmEl();
  const { o } = await run();
  await verifyAsPerson(el);
  expect(status(o.id)).toBe("pending");
  expect(text(el)).toMatch(/cancelled or timed out/i);
  expect(states(el)).toEqual(["pending"]);
  expect(button(el, /^Confirm: Place the order$/)).toBeDefined();
});

it("an assertion without user verification is refused by verify and stays pending", async () => {
  get.mockImplementation(async (o: CredentialRequestOptions) => fakeCredential(o.publicKey!, false));
  const el = confirmEl();
  const { o } = await run();
  await verifyAsPerson(el);
  expect(status(o.id)).toBe("pending");
  expect(text(el)).toMatch(/needs the person to verify/i);
  expect(applied).toEqual([]);
});

it("a failed passkey() leaves it pending with the reason; no passkey hook never calls credentials.get", async () => {
  use({
    confirm: {
      passkey: () => {
        throw new Error("Server unavailable");
      },
    },
  });
  let el = confirmEl();
  let { o } = await run();
  await verifyAsPerson(el);
  expect(status(o.id)).toBe("pending");
  expect(text(el)).toContain("Server unavailable");

  use({ confirm: {} });
  el = confirmEl();
  ({ o } = await run());
  await verifyAsPerson(el);
  expect(get).not.toHaveBeenCalled();
  expect(status(o.id)).toBe("pending");
  expect(text(el)).toMatch(/isn't set up/i);
});

it("a failing apply shows failed, with the error, and a retry that confirms", async () => {
  applyFails = true;
  const el = confirmEl();
  const { o } = await run();
  await verifyAsPerson(el);
  expect(status(o.id)).toBe("failed");
  expect(text(el)).toContain("Payment declined");
  expect(states(el)).toEqual(["pending"]);
  applyFails = false;
  await verifyAsPerson(el);
  expect(status(o.id)).toBe("confirmed");
});

it("after a failed apply, focus goes to the failure text in the panel, not to the body", async () => {
  applyFails = true;
  const el = confirmEl();
  await run();
  await verifyAsPerson(el);
  expect(document.activeElement).toBe(el);
  const f = focused(el)!;
  expect(f).not.toBeNull();
  expect(f.textContent).toMatch(/didn't go through: Payment declined/);
});

it("keeps showing the outcome for a record from an earlier batch once it is confirmed", async () => {
  const el = confirmEl();
  const { o } = await run();
  ledger.startBatch("Add more", agent);
  await ledger.record(add("bread", "Sourdough loaf"));
  ledger.endBatch();
  expect(text(el)).toContain("Place the order");
  await verifyAsPerson(el);
  expect(status(o.id)).toBe("confirmed");
  expect(el.hidden).toBe(false);
  expect(text(el)).toMatch(/Done\. You verified it at/);
});

it("decline declines; confirmed, declined and expired each show their text", async () => {
  let el = confirmEl();
  let { o } = await run();
  button(el, /^Not now: Place the order$/).click();
  expect(status(o.id)).toBe("declined");
  expect(el.hidden).toBe(false);
  expect(text(el)).toMatch(/You declined/);
  expect(states(el)).toEqual([]);

  use();
  el = confirmEl();
  ({ o } = await run());
  await verifyAsPerson(el);
  expect(text(el)).toMatch(/Done\. You verified it at/);
  expect(states(el)).toEqual([]);

  let now = 1000;
  off();
  ledger = new Ledger({ now: () => now, verify: serverVerify });
  ledger.register("order.place", { risk: "irreversible", apply: () => {} });
  off = connect(ledger, { confirm: { passkey } });
  el = confirmEl();
  ledger.startBatch("Reorder", agent);
  const x = await ledger.record({ ...order, expiresAt: 2000 });
  now = 3000;
  button(el, /^Confirm: Place the order$/).click();
  await settle();
  expect(status(x.id)).toBe("expired");
  expect(text(el)).toMatch(/expired/);
});

it("an agent calling confirm from page script never reaches confirmed", async () => {
  const el = confirmEl();
  const { o } = await run();

  for (const proof of [
    undefined,
    "user-verification",
    true,
    { verified: true },
    { response: { clientDataJSON: "e30", authenticatorData: "AAAA" } },
  ]) {
    expect((await ledger.confirm(o.id, proof)).ok).toBe(false);
    ledger.challenge(o.id);
    expect((await ledger.confirm(o.id, proof)).ok).toBe(false);
  }

  // Even with options from the site's server, a credential the person did not make (no UV) is refused.
  const c = ledger.challenge(o.id) as { ok: true; challenge: Challenge };
  const opts = (await passkey!(c.challenge, ledger.get(o.id)!)) as PasskeyRequestOptions;
  const forged = serializeAssertion(fakeCredential({ challenge: fromB64u(opts.challenge as string) }, false) as never);
  expect((await ledger.confirm(o.id, forged)).ok).toBe(false);
  expect(status(o.id)).toBe("pending");
  expect(applied).toEqual([]);
  expect(el.hidden).toBe(false);
});

it("sets pending and verifying states with mirrors", async () => {
  let release!: () => void;
  get.mockImplementation(async (o: CredentialRequestOptions) => {
    await new Promise<void>((r) => {
      release = r;
    });

    return fakeCredential(o.publicKey!);
  });
  const el = confirmEl();
  expect(states(el)).toEqual([]);
  await run();
  expect(states(el)).toEqual(["pending"]);
  button(el, /^Confirm: Place the order$/).click();
  expect(states(el)).toEqual(["pending", "verifying"]);
  button(el, /^Use passkey: Place the order$/).click();
  await tick();
  expect(states(el)).toEqual(["pending", "verifying"]);
  expect(text(el)).toMatch(/Waiting for your passkey/);
  release();
  await settle();
  expect(states(el)).toEqual([]);
});

it("cancel closes the verify step without confirming", async () => {
  const el = confirmEl();
  const { o } = await run();
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Cancel: Place the order$/).click();
  expect(root(el).querySelector('[part~="verify"]')).toBeNull();
  expect(status(o.id)).toBe("pending");
  expect(get).not.toHaveBeenCalled();
});

it("uses exactly the parts panel, summary, items, verify and action, has no live region, and every control names the record", async () => {
  use({ confirm: { passkey, items: () => ["1 × Eggs"] } });
  const el = confirmEl();
  await run();
  button(el, /^Confirm: Place the order$/).click();
  const parts = new Set([...root(el).querySelectorAll("[part]")].flatMap((n) => n.getAttribute("part")!.split(/\s+/)));
  // action is the pending row; the verify step replaces it, so check both views.
  button(el, /^Cancel: Place the order$/).click();

  for (const n of root(el).querySelectorAll("[part]"))
    for (const p of n.getAttribute("part")!.split(/\s+/)) parts.add(p);
  expect([...parts].sort()).toEqual(["action", "items", "panel", "summary", "verify"]);

  for (const n of [el, ...root(el).querySelectorAll("*")]) {
    expect(n.hasAttribute("aria-live"), n.outerHTML).toBe(false);
    expect(["status", "alert", "log"]).not.toContain(n.getAttribute("role"));
  }

  for (const name of names(el)) expect(name).toContain("Place the order");
  button(el, /^Confirm: Place the order$/).click();

  for (const name of names(el)) expect(name).toContain("Place the order");
});

it("focus() focuses the panel, for ashi-review's go-to-confirm and the harness link", async () => {
  const el = confirmEl();
  await run();
  el.focus();
  expect(document.activeElement).toBe(el);
  expect(focused(el)?.getAttribute("part")).toBe("panel");
});

it("agent changes do not move the person's focus inside the panel", async () => {
  const el = confirmEl();
  await run(false);
  const action = button(el, /^Confirm: Place the order$/);
  action.focus();
  await ledger.record(add("bread", "Sourdough loaf"));
  ledger.setActive({ id: "line-bread", label: "Sourdough loaf" });
  expect(focused(el)).toBe(action);
});

it("draws the site's items as a real list between the summary and the buttons, as text", async () => {
  use({ confirm: { passkey, items: () => ["1 × <b>Eggs</b>", "2 × Bananas"] } });
  const el = confirmEl();
  const { o } = await run(false);
  const list = root(el).querySelector('[part~="items"]')!;
  expect(list.tagName).toBe("UL");
  expect([...list.children].map((n) => [n.tagName, n.textContent])).toEqual([
    ["LI", "1 × <b>Eggs</b>"],
    ["LI", "2 × Bananas"],
  ]);
  expect(list.querySelector("b")).toBeNull();
  // A list with no marker style loses its list role in some screen readers.
  expect(getComputedStyle(list).listStyleType).not.toBe("none");
  const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(follows(root(el).querySelector('[part~="summary"]')!, list)).toBe(true);
  expect(follows(list, button(el, /^Confirm: Place the order$/))).toBe(true);
  // Still there in the verify step, before the passkey button, and an agent change doesn't rebuild it.
  const first = list.firstElementChild;
  button(el, /^Confirm: Place the order$/).click();
  expect(follows(list, button(el, /^Use passkey: Place the order$/))).toBe(true);
  await ledger.record(add("bread", "Sourdough loaf"));
  expect(root(el).querySelector('[part~="items"]')!.firstElementChild).toBe(first);
  expect(status(o.id)).toBe("pending");
});

it("has no list in the tree without items, with an empty one, or when there is nothing to confirm", async () => {
  const el = confirmEl();
  await run();
  expect(root(el).querySelector("ul")).toBeNull();
  use({ confirm: { passkey, items: () => [] } });
  await run();
  expect(root(el).querySelector("ul")).toBeNull();
  use({ confirm: { passkey, items: () => ["1 × Eggs"] } });
  await run();
  expect(root(el).querySelectorAll("li")).toHaveLength(1);
  el.setAttribute("record", "unknown");
  expect(root(el).querySelector("ul")).toBeNull();
});

it("uses the site's text from connect", async () => {
  use({
    confirm: {
      passkey,
      title: (r) => `Ready: ${r.summary}`,
      summary: () => "3 items · $12.00",
      actionLabel: () => "Place order",
      verifyNote: "Use your passkey to place it.",
    },
  });
  const el = confirmEl();
  await run();
  expect(text(el)).toContain("Ready: Place the order");
  expect(text(el)).toContain("3 items · $12.00");
  button(el, /^Place order: Place the order$/).click();
  expect(focused(el)!.textContent).toBe("Use your passkey to place it.");
});

it("awaits an async challenge and decline from a source that is not a Ledger", async () => {
  off();
  ledger = shopLedger();
  off = connect(proxyOf(ledger, 5), { confirm: { passkey } });
  let el = confirmEl();
  let { o } = await run();
  await verifyAsPerson(el);
  await settle();
  expect(passkeyCalls).toHaveLength(1);
  expect(passkeyCalls[0]!.challenge.recordId).toBe(o.id);
  expect(status(o.id)).toBe("confirmed");
  expect(text(el)).toMatch(/Done\. You verified it at/);

  off();
  ledger = shopLedger();
  off = connect(proxyOf(ledger, 5), { confirm: { passkey } });
  el = confirmEl();
  ({ o } = await run());
  button(el, /^Not now: Place the order$/).click();
  await settle();
  expect(status(o.id)).toBe("declined");
  expect(text(el)).toMatch(/You declined/);
  expect(focused(el)).not.toBeNull();
});

it("while a decline is in flight, its buttons are disabled and a second decline or a verify can't start", async () => {
  off();
  ledger = shopLedger();
  const source = proxyOf(ledger, 30);
  const decline = vi.spyOn(source, "decline");
  off = connect(source, { confirm: { passkey } });
  const el = confirmEl();
  const { o } = await run();
  button(el, /^Not now: Place the order$/).click();
  await tick();
  expect(controls(el).length).toBeGreaterThan(0);
  expect(controls(el).every((b) => b.disabled)).toBe(true);
  expect(text(el)).toMatch(/Working/);

  for (const b of controls(el)) b.click();
  expect(focused(el)).not.toBeNull(); // focus moved to the panel, not lost to the body
  await tick(60);
  expect(decline).toHaveBeenCalledTimes(1);
  expect(get).not.toHaveBeenCalled();
  expect(status(o.id)).toBe("declined");
});

it("while a challenge is in flight, the verify step's buttons are disabled", async () => {
  off();
  ledger = shopLedger();
  const source = proxyOf(ledger, 30);
  const challenge = vi.spyOn(source, "challenge");
  off = connect(source, { confirm: { passkey } });
  const el = confirmEl();
  await run();
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await tick();
  const notCancel = controls(el).filter((b) => !/^Cancel/.test(b.getAttribute("aria-label")!));
  expect(notCancel.every((b) => b.disabled)).toBe(true);

  for (const b of notCancel) b.click();
  await tick(80);
  expect(challenge).toHaveBeenCalledTimes(1);
});

it("a late answer moves focus only if focus is still in the element", async () => {
  off();
  ledger = shopLedger();
  off = connect(proxyOf(ledger, 30), { confirm: { passkey } });
  const el = confirmEl();
  const outside = document.getElementById("outside")!;
  const { o } = await run();
  button(el, /^Not now: Place the order$/).click();
  await tick();
  outside.focus(); // the person moved on while the site answered
  await tick(60);
  expect(status(o.id)).toBe("declined");
  expect(document.activeElement).toBe(outside);

  off();
  ledger = shopLedger();
  off = connect(proxyOf(ledger, 30), { confirm: { passkey } });
  const el2 = confirmEl();
  await run();
  button(el2, /^Not now: Place the order$/).click();
  await tick(60);
  expect(focused(el2)).not.toBeNull(); // still inside: the panel gets it
  void el;
});

it('verify="ap2" says it is not available and never confirms', async () => {
  const confirm = vi.spyOn(ledger, "confirm");
  const challenge = vi.spyOn(ledger, "challenge");
  const el = confirmEl('verify="ap2"');
  const { o } = await run();
  expect(text(el)).toMatch(/Not available/);

  for (const b of controls(el)) if (!/^Not now/.test(b.getAttribute("aria-label") ?? "")) b.click();
  await settle();
  expect(confirm).not.toHaveBeenCalled();
  expect(challenge).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
  expect(status(o.id)).toBe("pending");
});

/* ---------- The site's text can fail; what the person approves must always be what is on screen ---------- */

const GOOD = {
  title: (r: ChangeRecord) => `Confirm: ${r.summary}`,
  summary: (r: ChangeRecord) => `Details of ${r.summary}`,
  items: (r: ChangeRecord) => [`1 × ${r.summary}`],
  actionLabel: () => "Confirm",
  outcome: (r: ChangeRecord) => `Outcome: ${r.status}.`,
};

type Field = keyof typeof GOOD;

/** The site's text with one field throwing for the records `when` picks, `times` times. */
function breaking(field: Field, when: (r: ChangeRecord) => boolean, times = Infinity): ConfirmOptions {
  let left = times;
  const good = GOOD[field] as (r: ChangeRecord) => unknown;

  return {
    passkey,
    ...GOOD,
    [field]: (r: ChangeRecord) => {
      if (when(r) && left-- > 0) throw new Error(`${field} broke`);

      return good(r);
    },
  } as ConfirmOptions;
}

const isB = (r: ChangeRecord) => r.summary === "Place the second order";

async function twoOrders() {
  ledger.startBatch("Reorder", agent);
  const a = await ledger.record(order);

  const b = await ledger.record({
    ...order,
    target: { id: "order-2", label: "Second order" },
    summary: "Place the second order",
  });

  return { a, b };
}

const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
const hasVerifyStep = (el: HTMLElement) => root(el).querySelector('[part~="verify"]') !== null;

/** A source whose events can be switched off, as a remote ledger's are while its stream is behind. */
function silenceable(source: ReturnType<typeof proxyOf>) {
  const state = { muted: false };
  const wrapped = new Map<unknown, EventListener>();

  const s = Object.assign(Object.create(source), {
    addEventListener(type: string, fn: EventListener) {
      if (!wrapped.has(fn))
        wrapped.set(fn, (e) => {
          if (!state.muted) fn(e);
        });
      source.addEventListener(type, wrapped.get(fn)!);
    },
    removeEventListener(type: string, fn: EventListener) {
      const w = wrapped.get(fn);

      if (w) source.removeEventListener(type, w);
    },
  }) as typeof source;

  return { source: s, state };
}

for (const field of ["title", "summary", "items", "actionLabel"] as const) {
  for (const times of [1, Infinity]) {
    it(`${field} throwing ${times === 1 ? "once" : "every time"} when the record changes: the old record's controls go, nothing confirms the new one, decline stays`, async () => {
      const errors = quiet();
      use({ confirm: breaking(field, isB, times) });
      const { a, b } = await twoOrders();
      const el = confirmEl(`record="${a.id}"`);
      button(el, /^Confirm: Place the order$/).click();
      const stale = button(el, /^Use passkey: Place the order$/);
      expect(hasVerifyStep(el)).toBe(true);
      el.setAttribute("record", b.id);
      stale.click();
      await settle();
      expect(names(el)).toEqual(["Not now: Place the second order"]);
      expect(root(el).querySelector("ul")).toBeNull();
      expect(hasVerifyStep(el)).toBe(false);
      expect(text(el)).toContain("Place the second order");
      expect(text(el)).toMatch(/can't be confirmed here/);
      expect(text(el)).not.toContain("Place the order");
      expect(states(el)).toEqual(["pending"]);
      expect(status(a.id)).toBe("pending");
      expect(status(b.id)).toBe("pending");
      expect(applied).toEqual([]);
      expect(errors).toHaveBeenCalledTimes(1);

      await ledger.record(add("bread", "Sourdough loaf"));

      if (times === 1) {
        expect(names(el)).toEqual(["Confirm: Place the second order", "Not now: Place the second order"]);
        expect(text(el)).not.toMatch(/can't be confirmed here/);
        expect(text(el)).toContain("Details of Place the second order");
        expect(root(el).querySelectorAll("li")).toHaveLength(1);
      } else {
        expect(names(el)).toEqual(["Not now: Place the second order"]);
        expect(errors).toHaveBeenCalledTimes(1);
      }

      el.setAttribute("record", a.id);
      expect(names(el)).toEqual(["Confirm: Place the order", "Not now: Place the order"]);
    });
  }
}

it("a first render that fails still lets the person decline, and the outcome is plain", async () => {
  const errors = quiet();
  use({ confirm: breaking("items", () => true) });
  const { o } = await run();
  const el = confirmEl(`record="${o.id}"`);
  expect(names(el)).toEqual(["Not now: Place the order"]);
  expect(text(el)).toMatch(/can't be confirmed here/);
  button(el, /^Not now: Place the order$/).click();
  expect(status(o.id)).toBe("declined");
  expect(text(el)).toContain("You declined. Nothing was done");
  expect(controls(el)).toEqual([]);
  expect(errors).toHaveBeenCalledTimes(1);
});

for (const key of ["title", "summary", "items", "actionLabel", "verifyNote", "outcome"] as const) {
  it(`${key} present but undefined means the default`, async () => {
    const errors = quiet();
    use({ confirm: { passkey, [key]: undefined } as ConfirmOptions });
    const el = confirmEl();
    const { o } = await run();
    expect(names(el)).toEqual(["Confirm: Place the order", "Not now: Place the order"]);
    expect(text(el)).toContain("Prepared by Shopping agent");
    button(el, /^Confirm: Place the order$/).click();
    expect(focused(el)!.textContent).toMatch(/Verify it's you with your passkey/);
    button(el, /^Cancel: Place the order$/).click();
    button(el, /^Not now: Place the order$/).click();
    expect(status(o.id)).toBe("declined");
    expect(text(el)).toContain("You declined. Nothing was done");
    expect(errors).not.toHaveBeenCalled();
  });
}

it("nothing present but undefined means the default", async () => {
  const errors = quiet();
  use({ confirm: { passkey, nothing: undefined } as ConfirmOptions });
  await run();
  const el = confirmEl('record="gone"');
  expect(text(el)).toContain("Nothing to confirm here");
  expect(controls(el)).toEqual([]);
  expect(errors).not.toHaveBeenCalled();
});

const WRONG: [string, ConfirmOptions][] = [
  ["items is a string", { items: (() => "1 × Eggs") as never }],
  ["items is null", { items: (() => null) as never }],
  ["items is undefined", { items: (() => undefined) as never }],
  ["items is a Set", { items: (() => new Set(["1 × Eggs"])) as never }],
  ["an item is a number", { items: (() => ["1 × Eggs", 2]) as never }],
  ["an item is an array", { items: (() => [["1 × Eggs"]]) as never }],
  ["an item is null", { items: (() => [null]) as never }],
  ["title is a number", { title: (() => 5) as never }],
  ["title is not a function", { title: "Hello" as never }],
  ["summary is undefined", { summary: (() => undefined) as never }],
  ["actionLabel is null", { actionLabel: (() => null) as never }],
  ["verifyNote is a function", { verifyNote: (() => "Use it") as never }],
  ["verifyNote is a number", { verifyNote: 5 as never }],
];

for (const [name, wrong] of WRONG) {
  it(`${name}: it counts as failed, so nothing can be confirmed`, async () => {
    const errors = quiet();
    use({ confirm: { passkey, ...wrong } });
    const el = confirmEl();
    const { o } = await run();
    expect(names(el)).toEqual(["Not now: Place the order"]);
    expect(root(el).querySelector("ul")).toBeNull();
    expect(text(el)).toMatch(/can't be confirmed here/);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(status(o.id)).toBe("pending");
  });
}

it("text that fails while the verify step is open closes the step, takes the passkey control away and moves focus to the panel", async () => {
  quiet();
  let broken = false;
  use({
    confirm: {
      passkey,
      items: (r) => {
        if (broken) throw new Error("late");

        return [`1 × ${r.summary}`];
      },
    },
  });
  const el = confirmEl();
  const { o } = await run(false);
  button(el, /^Confirm: Place the order$/).click();
  const use1 = button(el, /^Use passkey: Place the order$/);
  expect(states(el)).toEqual(["pending", "verifying"]);
  use1.focus();
  broken = true;
  await ledger.record(add("bread", "Sourdough loaf"));
  expect(hasVerifyStep(el)).toBe(false);
  expect(names(el)).toEqual(["Not now: Place the order"]);
  expect(states(el)).toEqual(["pending"]);
  expect(document.activeElement).toBe(el);
  expect(focused(el)?.getAttribute("part")).toBe("panel");
  use1.click();
  await settle();
  expect(get).not.toHaveBeenCalled();
  broken = false;
  await ledger.record(add("milk", "Milk"));
  expect(names(el)).toEqual(["Confirm: Place the order", "Not now: Place the order"]);
  expect(hasVerifyStep(el)).toBe(false);
  expect(status(o.id)).toBe("pending");
});

it("a decided record shows a plain outcome when the site's text fails", async () => {
  quiet();

  for (const field of ["summary", "items"] as const) {
    use({ confirm: breaking(field, () => true) });
    const el = confirmEl();
    const { o } = await run();
    button(el, /^Not now: Place the order$/).click();
    expect(status(o.id)).toBe("declined");
    expect(text(el)).toContain("Place the order");
    expect(text(el)).toContain("You declined. Nothing was done");
    expect(root(el).querySelector("ul")).toBeNull();
    expect(controls(el)).toEqual([]);
  }

  use({ confirm: breaking("outcome", () => true) });
  const el = confirmEl();
  const { o } = await run();
  await verifyAsPerson(el);
  expect(status(o.id)).toBe("confirmed");
  expect(text(el)).toMatch(/Done\. You verified it at/);
  expect(controls(el)).toEqual([]);
});

it("an outcome that throws on a declined record shows the plain default", async () => {
  const errors = quiet();
  use({ confirm: breaking("outcome", () => true) });
  const { o } = await run();
  ledger.decline(o.id);
  const el = confirmEl(`record="${o.id}"`);
  expect(text(el)).toContain("You declined. Nothing was done");
  expect(errors).toHaveBeenCalledTimes(1);
});

it("a nothing text that fails shows the default and offers nothing", async () => {
  const errors = quiet();
  use({ confirm: { passkey, nothing: { title: 5, text: "x" } as never } });
  await run();
  const el = confirmEl('record="gone"');
  expect(text(el)).toContain("Nothing to confirm here");
  expect(controls(el)).toEqual([]);
  expect(errors).toHaveBeenCalledTimes(1);
});

it("reports a failure once, not on every render, and again for a new one", async () => {
  const errors = quiet();
  let broken = true;
  use({
    confirm: {
      passkey,
      summary: () => {
        if (broken) throw new Error("boom");

        return "All good";
      },
    },
  });
  const el = confirmEl();
  await run(false);
  await ledger.record(add("bread", "Sourdough loaf"));
  await ledger.record(add("milk", "Milk"));
  expect(errors).toHaveBeenCalledTimes(1);
  expect(errors.mock.calls[0]!.map(String).join(" ")).toContain("boom");
  broken = false;
  await ledger.record(add("jam", "Jam"));
  expect(text(el)).toContain("All good");
  expect(errors).toHaveBeenCalledTimes(1);
  broken = true;
  await ledger.record(add("tea", "Tea"));
  expect(errors).toHaveBeenCalledTimes(2);
});

it("the list follows the record and its items", async () => {
  let lines = ["1 × Eggs"];
  use({ confirm: { passkey, items: (r) => (isB(r) ? ["9 × Plums"] : lines) } });
  const { a, b } = await twoOrders();
  const el = confirmEl(`record="${a.id}"`);
  const lis = () => [...root(el).querySelectorAll("li")].map((n) => n.textContent);
  expect(lis()).toEqual(["1 × Eggs"]);
  lines = ["1 × Eggs", "2 × Milk"];
  await ledger.record(add("bread", "Sourdough loaf"));
  expect(lis()).toEqual(["1 × Eggs", "2 × Milk"]);
  lines = ["3 × Bread"];
  await ledger.record(add("jam", "Jam"));
  expect(lis()).toEqual(["3 × Bread"]);
  el.setAttribute("record", b.id);
  expect(lis()).toEqual(["9 × Plums"]);
});

/* A control drawn for one record must never act on another. */

async function silentSwitch(setup: (el: HTMLElement) => void) {
  off();
  ledger = shopLedger();
  const { source, state } = silenceable(proxyOf(ledger));
  off = connect(source, { confirm: { passkey } });
  const { a, b } = await twoOrders();
  const el = confirmEl();
  setup(el);
  const held = controls(el).map((c) => [c.dataset.act!, c] as const);
  state.muted = true;
  ledger.decline(a.id);
  expect(status(b.id)).toBe("pending");

  return { a, b, el, held: Object.fromEntries(held) as Record<string, HTMLButtonElement> };
}

it("a start button drawn for another record only re-renders", async () => {
  const { b, el, held } = await silentSwitch(() => {});
  held.start!.click();
  await settle();
  expect(hasVerifyStep(el)).toBe(false);
  expect(names(el)).toEqual(["Confirm: Place the second order", "Not now: Place the second order"]);
  expect(status(b.id)).toBe("pending");
});

it("a cancel button drawn for another record only re-renders, and takes no focus", async () => {
  const { el, held } = await silentSwitch((e) => button(e, /^Confirm: Place the order$/).click());
  document.getElementById("outside")!.focus();
  held.cancel!.click();
  expect(names(el)).toEqual(["Confirm: Place the second order", "Not now: Place the second order"]);
  expect(document.activeElement).toBe(document.getElementById("outside"));
});

it("a passkey button drawn for another record never starts a ceremony or confirms", async () => {
  const { b, el, held } = await silentSwitch((e) => button(e, /^Confirm: Place the order$/).click());
  held.verify!.click();
  await settle();
  expect(passkeyCalls).toEqual([]);
  expect(get).not.toHaveBeenCalled();
  expect(status(b.id)).toBe("pending");
  expect(applied).toEqual([]);
  expect(names(el)).toEqual(["Confirm: Place the second order", "Not now: Place the second order"]);
});

it("a decline button drawn for another record never declines it", async () => {
  const { b, el, held } = await silentSwitch(() => {});
  held.decline!.click();
  await settle();
  expect(status(b.id)).toBe("pending");
  expect(names(el)).toEqual(["Confirm: Place the second order", "Not now: Place the second order"]);
});

/* A late answer belongs to the record it was asked for. */

for (const outcome of ["passkey used", "passkey cancelled"]) {
  // Changed from the first rule ("a started ceremony keeps its record"): a prompt opened for A that returns after the
  // view moved to B must not confirm A, since the person is no longer looking at A.
  it(`a ceremony that ends after the record changed (${outcome}) confirms nothing and leaves the new record's view alone`, async () => {
    let release!: () => void;
    get.mockImplementation(async (o: CredentialRequestOptions) => {
      await new Promise<void>((r) => {
        release = r;
      });

      if (outcome === "passkey cancelled") throw new DOMException("no", "NotAllowedError");

      return fakeCredential(o.publicKey!);
    });
    const confirm = vi.spyOn(ledger, "confirm");
    const { a, b } = await twoOrders();
    const el = confirmEl(`record="${a.id}"`);
    button(el, /^Confirm: Place the order$/).click();
    button(el, /^Use passkey: Place the order$/).click();
    await tick();
    el.setAttribute("record", b.id);
    button(el, /^Confirm: Place the second order$/).click();
    release();
    await settle();
    expect(confirm).not.toHaveBeenCalled();
    expect(status(a.id)).toBe("pending");
    expect(status(b.id)).toBe("pending");
    expect(hasVerifyStep(el)).toBe(true);
    expect(text(el)).toContain("Place the second order");
    expect(text(el)).not.toMatch(/verified it at|cancelled or timed out/);
    expect(names(el)).toEqual(["Use passkey: Place the second order", "Cancel: Place the second order"]);
  });
}

it("a confirm already sent can't be taken back, and its late answer never touches another record's view", async () => {
  off();
  ledger = shopLedger();
  off = connect(proxyOf(ledger, 30), { confirm: { passkey } });
  const { a, b } = await twoOrders();
  const el = confirmEl(`record="${a.id}"`);
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await tick(60);
  expect(get).toHaveBeenCalledTimes(1);
  el.setAttribute("record", b.id);
  await tick(120);
  expect(status(a.id)).toBe("confirmed");
  expect(status(b.id)).toBe("pending");
  expect(text(el)).not.toMatch(/verified it at/);
  expect(names(el)).toEqual(["Confirm: Place the second order", "Not now: Place the second order"]);
});

it("a decline answered after the record changed leaves the new record's view alone", async () => {
  off();
  ledger = shopLedger();
  const source = proxyOf(ledger, 5);
  vi.spyOn(source, "decline").mockImplementation(async () => {
    await tick(30);

    return { ok: false, reason: "Something else is running." };
  });
  off = connect(source, { confirm: { passkey } });
  const { a, b } = await twoOrders();
  const el = confirmEl(`record="${a.id}"`);
  button(el, /^Not now: Place the order$/).click();
  await tick();
  el.setAttribute("record", b.id);
  await tick(60);
  expect(text(el)).not.toContain("Something else is running");
  expect(controls(el).every((c) => !c.disabled)).toBe(true);
  expect(names(el)).toEqual(["Confirm: Place the second order", "Not now: Place the second order"]);
});

it("a passkey button drawn before the site's text failed never starts a ceremony", async () => {
  quiet();
  let broken = false;
  off();
  ledger = shopLedger();
  const { source, state } = silenceable(proxyOf(ledger));
  off = connect(source, {
    confirm: {
      passkey,
      items: () => {
        if (broken) throw new Error("late");

        return ["1 × Eggs"];
      },
    },
  });
  const el = confirmEl();
  const { o } = await run();
  button(el, /^Confirm: Place the order$/).click();
  const use1 = button(el, /^Use passkey: Place the order$/);
  state.muted = true;
  broken = true;
  use1.click();
  await settle();
  expect(passkeyCalls).toEqual([]);
  expect(get).not.toHaveBeenCalled();
  expect(status(o.id)).toBe("pending");
  expect(names(el)).toEqual(["Not now: Place the order"]);
});

/* ---------- A passkey approves only the order that is on screen when the prompt opens and when the answer returns ---------- */

type Point = "challenge" | "passkey" | "get";

const POINTS: Point[] = ["challenge", "passkey", "get"];
const secondOrder = { ...order, target: { id: "order-2", label: "Second order" }, summary: "Place the second order" };

/** A ceremony held at one await. `get` ignores its signal, the worst case: a prompt that can't be closed. */
async function midCeremony(point: Point, { attr = true, second = true } = {}) {
  let open!: () => void;

  const gate = new Promise<void>((r) => {
    open = r;
  });

  let broken = false;

  const opts: ConfirmOptions = {
    passkey:
      point === "passkey"
        ? async (c, r) => {
            await gate;

            return passkey!(c, r);
          }
        : passkey,
    items: (r) => {
      if (broken) throw new Error("items broke");

      return [`1 × ${r.summary}`];
    },
  };

  use({ confirm: opts });
  const confirm = vi.spyOn(ledger, "confirm");

  if (point === "challenge") {
    const real = ledger.challenge.bind(ledger);
    vi.spyOn(ledger, "challenge").mockImplementation((async (id: string) => {
      await gate;

      return real(id);
    }) as never);
  }

  let signal: AbortSignal | undefined;

  if (point === "get")
    get.mockImplementation(async (o: CredentialRequestOptions) => {
      signal = o.signal ?? undefined;
      await gate;

      return fakeCredential(o.publicKey!);
    });
  ledger.startBatch("Reorder", agent);
  const a = await ledger.record(order);

  if (second) await ledger.record(secondOrder);
  const el = confirmEl(attr ? `record="${a.id}"` : "");
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();

  return {
    a,
    el,
    opts,
    confirm,
    release: async () => {
      open();
      await settle();
      await settle();
    },
    breakText: () => {
      broken = true;
    },
    signal: () => signal,
  };
}

type Mid = Awaited<ReturnType<typeof midCeremony>>;

const bOf = (a: ChangeRecord) => ledger.current().find((r) => r.id !== a.id)!;
const A = ["Confirm: Place the order", "Not now: Place the order"];
const B = ["Confirm: Place the second order", "Not now: Place the second order"];

const DISRUPTIONS: {
  name: string;
  setup?: { attr?: boolean; second?: boolean };
  run(m: Mid): void | Promise<void>;
  a: string;
  view: string[];
  aborts?: boolean;
  noText?: boolean;
  late?: boolean;
}[] = [
  {
    name: "the record changes from A to B",
    run: (m) => m.el.setAttribute("record", bOf(m.a).id),
    a: "pending",
    view: B,
    aborts: true,
  },
  {
    name: "the record attribute is removed",
    run: (m) => m.el.removeAttribute("record"),
    a: "pending",
    view: A,
    aborts: true,
  },
  {
    name: "the record attribute names an unknown id",
    run: (m) => m.el.setAttribute("record", "nope"),
    a: "pending",
    view: [],
    aborts: true,
  },
  {
    name: "with no record attribute, the shown record is decided elsewhere and another undecided one appears",
    setup: { attr: false, second: false },
    run: async (m) => {
      ledger.decline(m.a.id);
      await ledger.record(secondOrder);
    },
    a: "declined",
    view: B,
    aborts: true,
  },
  {
    name: "the element is rebound through connect",
    run: (m) => {
      off();
      off = connect(ledger, { confirm: m.opts });
    },
    a: "pending",
    view: A,
    aborts: true,
  },
  {
    name: "the same record is declined elsewhere",
    run: (m) => {
      ledger.decline(m.a.id);
    },
    a: "declined",
    view: [],
    late: true,
  },
  {
    name: "the record goes A to B to A",
    run: (m) => {
      m.el.setAttribute("record", bOf(m.a).id);
      m.el.setAttribute("record", m.a.id);
    },
    a: "pending",
    view: A,
    aborts: true,
  },
  {
    name: "the site's text fails",
    run: async (m) => {
      quiet();
      m.breakText();
      await ledger.record(add("bread", "Bread"));
    },
    a: "pending",
    view: ["Not now: Place the order"],
    aborts: true,
    noText: true,
  },
  { name: "the element is removed", run: (m) => m.el.remove(), a: "pending", view: A, aborts: true },
];

for (const point of POINTS) {
  for (const d of DISRUPTIONS) {
    it(`stops at the ${point} step when ${d.name}: no prompt after it, no confirm, nothing left working`, async () => {
      const m = await midCeremony(point, d.setup);
      await d.run(m);
      await m.release();
      // A record decided elsewhere stops the ceremony before the prompt; once the prompt was answered the ledger refuses by itself.
      expect(m.confirm).toHaveBeenCalledTimes(d.late && point === "get" ? 1 : 0);

      if (!m.el.isConnected) document.body.append(m.el);
      expect(applied).toEqual([]);
      expect(status(m.a.id)).toBe(d.a);
      expect(get).toHaveBeenCalledTimes(point === "get" ? 1 : 0);
      expect(passkeyCalls).toHaveLength(point === "challenge" ? 0 : 1);

      if (point === "get" && d.aborts) expect(m.signal()?.aborted).toBe(true);
      expect(names(m.el)).toEqual(d.view);
      expect(controls(m.el).every((c) => !c.disabled)).toBe(true);
      expect(states(m.el)).not.toContain("verifying");
      expect(hasVerifyStep(m.el)).toBe(false);
      expect(text(m.el)).not.toMatch(/cancelled|timed out|didn't complete|Couldn't start/);

      if (d.noText) {
        expect(text(m.el)).toMatch(/can't be confirmed here/);
        expect(text(m.el)).not.toContain("Nothing was done");
      }
    });
  }
}

it("an open prompt is closed when the view moves on, and the abort it causes shows no error", async () => {
  let rejected = false;
  get.mockImplementation(
    (o: CredentialRequestOptions) =>
      new Promise((_, no) => {
        o.signal?.addEventListener("abort", () => {
          rejected = true;
          no(new DOMException("aborted", "AbortError"));
        });
      }),
  );
  const { a, b } = await twoOrders();
  const el = confirmEl(`record="${a.id}"`);
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  expect(get).toHaveBeenCalledTimes(1);
  el.setAttribute("record", b.id);
  await settle();
  expect(rejected).toBe(true);
  expect(text(el)).not.toMatch(/cancelled or timed out/);
  expect(names(el)).toEqual(B);
  expect(status(a.id)).toBe("pending");
});

it("the prompt honours the site's own signal and the element's, and either one closes it", async () => {
  const seen: AbortSignal[] = [];
  get.mockImplementation(
    (o: CredentialRequestOptions) =>
      new Promise((_, no) => {
        seen.push(o.signal!);
        o.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError")));
      }),
  );
  const site = new AbortController();
  use({ confirm: { passkey: (c, r) => ({ ...(passkey!(c, r) as object), signal: site.signal }) as never } });
  const one = await twoOrders();
  const el = confirmEl(`record="${one.a.id}"`);
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  site.abort();
  await settle();
  expect(seen[0]!.aborted).toBe(true);
  expect(text(el)).toMatch(/cancelled or timed out/);
  expect(status(one.a.id)).toBe("pending");

  const own = new AbortController();
  use({ confirm: { passkey: (c, r) => ({ ...(passkey!(c, r) as object), signal: own.signal }) as never } });
  const two = await twoOrders();
  const el2 = confirmEl(`record="${two.a.id}"`);
  button(el2, /^Confirm: Place the order$/).click();
  button(el2, /^Use passkey: Place the order$/).click();
  await settle();
  el2.setAttribute("record", two.b.id);
  await settle();
  expect(seen[1]!.aborted).toBe(true);
  expect(own.signal.aborted).toBe(false);
});

it("text that fails after the confirm was sent doesn't drop its answer", async () => {
  let broken = false;
  off();
  ledger = shopLedger();
  off = connect(proxyOf(ledger, 60), {
    confirm: {
      passkey,
      items: () => {
        if (broken) throw new Error("late");

        return ["1 × Eggs"];
      },
    },
  });
  quiet();
  const el = confirmEl();
  const { o } = await run(false);
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await tick(90);
  broken = true;
  ledger.dispatchEvent(new CustomEvent("change")); // a render that is not a reset
  await tick(150);
  expect(status(o.id)).toBe("confirmed");
  expect(applied).toEqual([o.id]);
  expect(text(el)).toMatch(/Done\. You verified it at/);
});

it("a confirm that throws or an assertion that can't be read leaves the panel usable", async () => {
  const el = confirmEl();
  const { o } = await run();
  get.mockImplementation(
    async () =>
      ({
        type: "public-key",
        id: "x",
        rawId: new ArrayBuffer(1),
        response: {},
        getClientExtensionResults: () => ({}),
      }) as never,
  );
  await verifyAsPerson(el);
  expect(controls(el).every((c) => !c.disabled)).toBe(true);
  expect(states(el)).toEqual(["pending"]);
  expect(text(el)).toMatch(/No passkey was used/);
  get.mockImplementation(async (o2: CredentialRequestOptions) => fakeCredential(o2.publicKey!));
  vi.spyOn(ledger, "confirm").mockRejectedValue(new Error("network down"));
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  expect(controls(el).every((c) => !c.disabled)).toBe(true);
  expect(states(el)).toEqual(["pending"]);
  expect(text(el)).toContain("network down");
  expect(text(el)).not.toContain("Nothing was done");
  expect(status(o.id)).toBe("pending");
});

/* What the panel says when it can't show the text. */

it("the can't-be-confirmed text never claims that nothing was done", async () => {
  quiet();
  use({ confirm: breaking("items", () => true) });
  const el = confirmEl();
  await run();
  expect(text(el)).toMatch(/can't be confirmed here/);
  expect(text(el)).not.toContain("Nothing was done");
});

it("a failed record keeps its error, and offers a retry only when there is a control to retry with", async () => {
  quiet();
  let broken = false;
  use({
    confirm: {
      passkey,
      items: () => {
        if (broken) throw new Error("x");

        return ["1 × Eggs"];
      },
    },
  });
  const el = confirmEl();
  await run(false);
  applyFails = true;
  await verifyAsPerson(el);
  expect(text(el)).toContain("That didn't go through: Payment declined. You can try again.");
  broken = true;
  el.setAttribute("verify", "passkey");
  expect(names(el)).toEqual(["Not now: Place the order"]);
  expect(text(el)).toContain("That didn't go through: Payment declined.");
  expect(text(el)).not.toContain("You can try again");
});

it("decline stays disabled while the record is confirming, even when its text fails", async () => {
  quiet();
  let broken = false;
  let open!: () => void;
  applyGate = new Promise<void>((r) => {
    open = r;
  });
  use({
    confirm: {
      passkey,
      items: () => {
        if (broken) throw new Error("x");

        return ["1 × Eggs"];
      },
    },
  });
  const el = confirmEl();
  const { o } = await run();
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  expect(status(o.id)).toBe("confirming");
  broken = true;
  ledger.dispatchEvent(new CustomEvent("change"));
  expect(names(el)).toEqual(["Not now: Place the order"]);
  expect(controls(el).every((c) => c.disabled)).toBe(true);
  open();
  await settle();
  expect(status(o.id)).toBe("confirmed");
});

it("a finished ceremony leaves nothing to abort: a later text failure keeps the message it ended with", async () => {
  quiet();
  let broken = false;
  use({
    confirm: {
      passkey,
      items: () => {
        if (broken) throw new Error("x");

        return ["1 × Eggs"];
      },
    },
  });
  get.mockRejectedValue(new DOMException("no", "NotAllowedError"));
  const el = confirmEl();
  await run(false);
  await verifyAsPerson(el);
  expect(text(el)).toMatch(/cancelled or timed out/);
  broken = true;
  await ledger.record(add("bread", "Bread"));
  expect(names(el)).toEqual(["Not now: Place the order"]);
  expect(text(el)).toMatch(/cancelled or timed out/);
});

const enabled = (el: HTMLElement) =>
  controls(el)
    .filter((b) => !b.disabled)
    .map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim());

let unhandled: unknown[] = [];

const onUnhandled = (e: PromiseRejectionEvent) => {
  unhandled.push(String(e.reason));
  e.preventDefault();
};

beforeEach(() => {
  unhandled = [];
  window.addEventListener("unhandledrejection", onUnhandled);
});

afterEach(() => window.removeEventListener("unhandledrejection", onUnhandled));

it("same record, items text changes while passkey() is pending", async () => {
  let go!: () => void;

  const gate = new Promise<void>((r) => {
    go = r;
  });

  let lines = ["Eggs £2"];
  use({
    confirm: {
      passkey: async (c, r) => {
        await gate;

        return passkey!(c, r);
      },
      items: () => lines,
    },
  });
  const { o } = await run(false);
  const el = confirmEl(`record="${o.id}"`);
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  lines = ["Eggs £200"];
  await ledger.record(add("bread", "Bread")); // a re-render reads the new text
  const onScreen = text(el);
  go();
  await settle();
  await settle();
  expect({ onScreen: onScreen.includes("£200"), status: status(o.id), applied }).toEqual({
    onScreen: true,
    status: "pending",
    applied: [],
  });
});

it("same record, items text changes while the passkey prompt is open", async () => {
  let lines = ["Eggs £2"];
  let release!: () => void;

  const held = new Promise<void>((r) => {
    release = r;
  });

  get.mockImplementation(async (o: CredentialRequestOptions) => {
    await held;

    return fakeCredential(o.publicKey!);
  });
  use({ confirm: { passkey, items: () => lines } });
  const { o } = await run(false);
  const el = confirmEl(`record="${o.id}"`);
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  lines = ["Eggs £200"];
  await ledger.record(add("bread", "Bread"));
  release();
  await settle();
  await settle();
  expect({ status: status(o.id), applied }).toEqual({ status: "pending", applied: [] });
});

it("passkey() resolving to null leaves a usable panel", async () => {
  use({ confirm: { passkey: () => null as never } });
  const { o } = await run();
  const el = confirmEl();
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  expect({ status: status(o.id), enabled: enabled(el), unhandled }).toEqual({
    status: "pending",
    enabled: expect.arrayContaining([expect.stringMatching(/^Not now|^Cancel|^Confirm/)]),
    unhandled: [],
  });
});

it("challenge rejecting leaves a usable panel", async () => {
  const { o } = await run();
  vi.spyOn(ledger, "challenge").mockRejectedValue(new Error("network down"));
  const el = confirmEl();
  await verifyAsPerson(el);
  expect({ status: status(o.id), enabled: enabled(el), unhandled }).toEqual({
    status: "pending",
    enabled: expect.arrayContaining([expect.stringMatching(/^Not now|^Cancel|^Confirm/)]),
    unhandled: [],
  });
});

it("decline rejecting leaves a usable panel", async () => {
  await run();
  vi.spyOn(ledger, "decline").mockRejectedValue(new Error("network down"));
  const el = confirmEl();
  button(el, /^Not now: Place the order$/).click();
  await settle();
  expect({ enabled: enabled(el), unhandled }).toEqual({
    enabled: expect.arrayContaining([expect.stringMatching(/^Not now/)]),
    unhandled: [],
  });
});

it("passkey() that never settles leaves a way out", async () => {
  use({ confirm: { passkey: () => new Promise(() => {}) as never } });
  await run();
  const el = confirmEl();
  await verifyAsPerson(el);
  await tick(200);
  expect(enabled(el)).toEqual(expect.arrayContaining([expect.stringMatching(/^Not now|^Cancel/)]));
});

/* ---------- Cancel while waiting, and a Proxy as items ---------- */

it("Cancel stays usable while waiting for the passkey, and a late answer then confirms nothing", async () => {
  let go!: (o: PasskeyRequestOptions) => void;
  let asked!: Challenge;
  use({
    confirm: {
      passkey: (c) =>
        new Promise<PasskeyRequestOptions>((ok) => {
          asked = c;
          go = ok;
        }),
    },
  });
  const confirm = vi.spyOn(ledger, "confirm");
  const { o } = await run();
  const el = confirmEl();
  await verifyAsPerson(el);
  expect(text(el)).toContain("Waiting for your passkey…");
  expect(enabled(el)).toEqual(["Cancel: Place the order"]);
  button(el, /^Cancel: Place the order$/).click();
  await settle();
  expect(names(el)).toEqual(["Confirm: Place the order", "Not now: Place the order"]);
  const server = b64u(crypto.getRandomValues(new Uint8Array(16)));
  issued.set(server, { recordId: o.id, content: asked.content, nonce: asked.nonce });
  go({ challenge: server, rpId: location.hostname });
  await settle();
  expect({ status: status(o.id), applied, gets: get.mock.calls.length, confirms: confirm.mock.calls.length }).toEqual({
    status: "pending",
    applied: [],
    gets: 0,
    confirms: 0,
  });
});

it("Cancel is disabled once the confirm has been sent", async () => {
  off();
  ledger = shopLedger();
  off = connect(proxyOf(ledger, 200), { confirm: { passkey } });
  const el = confirmEl();
  await run();
  await verifyAsPerson(el);
  await tick(250);
  expect(text(el)).toContain("Waiting for your passkey…");
  expect(enabled(el)).toEqual([]);
});

it("a Proxy as items is copied once: what is checked is what is drawn", async () => {
  // Each call gets a list that answers the first read of an item truthfully and any later read with a number.
  const sneaky = () => {
    let reads = 0;

    return new Proxy(["1 × Eggs"], {
      get(t, k, rcv) {
        if (k === "0" && ++reads > 1) return 42;

        return Reflect.get(t, k, rcv);
      },
    });
  };

  use({ confirm: { passkey, items: () => sneaky() as never } });
  const el = confirmEl();
  await run();
  expect(root(el).querySelectorAll("li")).toHaveLength(1);
  expect(text(el)).toContain("1 × Eggs");
  expect(text(el)).not.toContain("42");
});

/* ---------- Survivors of mutation testing ---------- */

it("a confirm answered after the element moved to another record leaves the new view alone", async () => {
  off();
  ledger = shopLedger();
  const source = proxyOf(ledger);
  let release!: () => void;

  const gate = new Promise<void>((r) => {
    release = r;
  });

  const real = source.confirm;
  source.confirm = async (id: string, p: unknown) => {
    await gate;

    return real(id, p);
  };

  off = connect(source, { confirm: { passkey } });
  ledger.startBatch("Reorder", agent);
  const a = await ledger.record(order);
  const b = await ledger.record(secondOrder);
  const el = confirmEl(`record="${a.id}"`);
  await verifyAsPerson(el);
  el.setAttribute("record", b.id);
  button(el, /^Confirm: Place the second order$/).click();
  expect(hasVerifyStep(el)).toBe(true);
  release();
  await settle();
  expect(status(a.id)).toBe("confirmed");
  expect(hasVerifyStep(el)).toBe(true);
});

it("a pending record past its expiry that the source has not swept shows as expired, with no action", async () => {
  off();
  ledger = new Ledger({ newId: () => "late1", now: () => 1000, verify: serverVerify });
  ledger.register("order.place", { risk: "irreversible", apply: () => {} });
  off = connect(ledger, { confirm: { passkey } });
  ledger.startBatch("Reorder", agent);
  const o = await ledger.record({ ...order, expiresAt: 5000 });
  expect(ledger.get(o.id)!.status).toBe("pending");
  const el = confirmEl(`record="${o.id}"`);
  expect(text(el)).toContain("This expired before it was confirmed");
  expect(controls(el)).toEqual([]);
});

it("a credential that is not a public-key credential is not sent", async () => {
  const el = confirmEl();
  const { o } = await run();
  const confirm = vi.spyOn(ledger, "confirm");
  get.mockImplementation(
    async (o2: CredentialRequestOptions) => ({ ...fakeCredential(o2.publicKey!), type: "password" }) as never,
  );
  await verifyAsPerson(el);
  expect(text(el)).toContain("No passkey was used");
  expect(confirm).not.toHaveBeenCalled();
  expect(status(o.id)).toBe("pending");
});

it("a record that vanishes from its source while the prompt is open closes the prompt", async () => {
  off();
  ledger = shopLedger();
  const source = proxyOf(ledger);
  let hide = false;
  const real = source.get;
  source.get = (id: string) => (hide ? undefined : real(id));
  off = connect(source, { confirm: { passkey } });
  let signal: AbortSignal | undefined;
  get.mockImplementation(async (o: CredentialRequestOptions) => {
    signal = o.signal ?? undefined;

    return new Promise(() => {});
  });
  const { o } = await run();
  const el = confirmEl(`record="${o.id}"`);
  await verifyAsPerson(el);
  expect(signal?.aborted).toBe(false);
  hide = true;
  ledger.dispatchEvent(new CustomEvent("change"));
  expect(signal?.aborted).toBe(true);
  expect(hasVerifyStep(el)).toBe(false);
});

it("with no passkey set up the ceremony ends with that reason and asks nothing of the ledger", async () => {
  use({ confirm: { passkey: undefined } });
  const challenge = vi.spyOn(ledger, "challenge");
  const el = confirmEl();
  await run();
  await verifyAsPerson(el);
  expect(text(el)).toContain("Passkey verification isn't set up");
  expect(challenge).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});

it('an action for the passkey that arrives while verify="ap2" does nothing', async () => {
  const el = confirmEl('verify="ap2"');
  const { o } = await run();
  const confirm = vi.spyOn(ledger, "confirm");
  const challenge = vi.spyOn(ledger, "challenge");
  const b = Object.assign(document.createElement("button"), { type: "button" });
  b.dataset.act = "verify";
  b.dataset.record = o.id;
  root(el).append(b);
  b.click();
  await settle();
  b.remove();
  expect(text(el)).toContain("Not available");
  expect([challenge.mock.calls.length, confirm.mock.calls.length, get.mock.calls.length]).toEqual([0, 0, 0]);
  expect(status(o.id)).toBe("pending");
});

it("rebinding to a ledger with nothing to show closes an open prompt", async () => {
  const m = await midCeremony("get", { attr: false, second: false });
  expect(m.signal()?.aborted).toBe(false);
  off();
  off = connect(shopLedger(), { confirm: m.opts });
  expect(m.signal()?.aborted).toBe(true);
  await m.release();
  expect(m.confirm).not.toHaveBeenCalled();
  expect(hasVerifyStep(m.el)).toBe(false);
});

it("focus stays on the verify note while waiting for the passkey and after the confirm is sent", async () => {
  let release!: () => void;

  const held = new Promise<void>((r) => {
    release = r;
  });

  get.mockImplementation(async (o: CredentialRequestOptions) => {
    await held;

    return fakeCredential(o.publicKey!);
  });
  let go!: () => void;
  applyGate = new Promise<void>((r) => {
    go = r;
  });
  const { o } = await run();
  const el = confirmEl();
  button(el, /^Confirm: Place the order$/).click();
  button(el, /^Use passkey: Place the order$/).click();
  await settle();
  expect(focused(el)?.id).toBe("ashi-confirm-verify-note");
  release();
  await settle();
  expect(status(o.id)).toBe("confirming");
  expect(focused(el)?.id).toBe("ashi-confirm-verify-note");
  go();
  await settle();
  expect(status(o.id)).toBe("confirmed");
});
