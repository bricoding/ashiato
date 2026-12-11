/**
 * The grocery example's server side of the passkey gate: a Vite dev-server middleware, in memory.
 * This is the real gate, not the page. The page (and so any agent driving it) can call these
 * endpoints, but only a person's passkey with user verification gets an order placed:
 *
 * - Enrolling a passkey needs a one-time code the dev server prints in its terminal, which page
 *   script can't read. (`ASHIATO_GROCERY_ENROL_CODE` fixes the code for tests; otherwise it is random and
 *   a new one is printed after each use or after five wrong tries.) Passkeys belong to the dev
 *   server's lifetime, not to a cookie, so throwing the session cookie away gains nothing. Enrolment
 *   is also refused while an agent run is going and once the session has enrolled. On a real site it
 *   sits behind the site's own sign-in and a step-up instead of a code.
 * - Challenges are issued here, random and single use, bound to `{ recordId, content, nonce }` (the
 *   ledger challenge's canonical content), short-lived, capped per session, and used up on every
 *   attempt, good or bad.
 * - User verification, origin and RP ID are checked here (`requireUserVerification: true`).
 * - The server places the order (`/api/order`) only with a verified assertion for that record, and
 *   uses it up. It places exactly the lines and total that were verified (the `content`), not what
 *   the page sends. A repeat for a placed record is a retry: it answers `placed` and places nothing.
 * - Only `/api/session` starts a session. Every other endpoint refuses a missing or unknown one.
 *
 * Library and internal errors are logged here; the page gets a fixed reason.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON, WebAuthnCredential } from "@simplewebauthn/server";
import type { Logger, Plugin, ViteDevServer } from "vite";

const RP_ID = "localhost";
const RP_NAME = "Ashiato grocery example";
const TTL_MS = 2 * 60_000;
const MAX_CHALLENGES = 20;
const MAX_CODE_TRIES = 5;
const COOKIE = "ashi_grocery_sid";

interface Line {
  sku: string;
  qty: number;
  name: string;
  price: number;
}

interface Placed {
  recordId: string;
  lines: Line[];
  total: number;
  at: number;
}

interface Issued {
  recordId: string;
  content: string;
  nonce: string;
  expires: number;
}

interface Session {
  running: boolean;
  enrolled: boolean;
  registration?: { challenge: string; expires: number };
  /** Server challenge → what it was issued for. Oldest first. */
  challenges: Map<string, Issued>;
  /** Record id → the content a person verified, until `/api/order` uses it or it expires. */
  verified: Map<string, { content: string; expires: number }>;
  placed: Placed[];
}

/** Thrown to refuse a request with a reason the page can show. */
class Refused extends Error {
  readonly status: number;
  constructor(message: string, status = 403) {
    super(message);
    this.status = status;
  }
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== "string" || !v) throw new Refused(`Missing ${name}`, 400);

  return v;
};

/** The challenge inside an assertion's clientDataJSON, without trusting anything else in it. */
function challengeOf(response: unknown): string | undefined {
  const data = (response as { response?: { clientDataJSON?: unknown } } | null)?.response?.clientDataJSON;

  if (typeof data !== "string") return undefined;

  try {
    const c = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as { challenge?: unknown };

    return typeof c.challenge === "string" ? c.challenge : undefined;
  } catch {
    return undefined;
  }
}

/** Whole cents in an amount, or NaN if it has parts of a cent (a float's own error doesn't count). */
const cents = (n: number): number => {
  const c = Math.round(n * 100);

  return Math.abs(n * 100 - c) < 1e-6 ? c : NaN;
};

/**
 * The order lines and total inside verified content (`canonical({ action, target, after })`). Content
 * is refused unless every line is well formed, no price is negative and the total is exactly the sum of
 * quantity × price in cents, so what the person approved can't be an order that adds up to something else.
 */
function orderOf(content: string): { lines: Line[]; total: number } | undefined {
  try {
    const after = (JSON.parse(content) as { after?: { lines?: unknown; total?: unknown } }).after;
    const lines = after?.lines;

    if (!Array.isArray(lines) || !lines.length || typeof after?.total !== "number") return undefined;

    if (
      !lines.every(
        (l) =>
          typeof l?.sku === "string" &&
          Number.isInteger(l?.qty) &&
          l.qty > 0 &&
          typeof l?.name === "string" &&
          Number.isFinite(l?.price),
      )
    )
      return undefined;
    let sum = 0;

    for (const l of lines) {
      const price = cents(l.price);

      if (!(price >= 0)) return undefined;
      sum += l.qty * price;
    }

    if (!Number.isSafeInteger(sum) || cents(after.total) !== sum) return undefined;

    return { lines: lines.map((l) => ({ sku: l.sku, qty: l.qty, name: l.name, price: l.price })), total: after.total };
  } catch {
    return undefined;
  }
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";

  for await (const chunk of req) {
    raw += chunk;

    if (raw.length > 64_000) throw new Refused("Request too large", 413);
  }

  try {
    const v: unknown = raw ? JSON.parse(raw) : {};

    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* fall through */
  }

  throw new Refused("Bad request", 400);
}

/** One dev server's state. Passkeys, enrolment code and placed orders live as long as the server. */
function createStore(log: Logger) {
  const sessions = new Map<string, Session>();
  const credentials = new Map<string, WebAuthnCredential>();
  /** Record id → the order placed for it, so a retry never places twice. */
  const placed = new Map<string, Placed>();
  const fixedCode = process.env.ASHIATO_GROCERY_ENROL_CODE || "";
  let code = fixedCode;
  let wrongTries = 0;

  const newCode = () => {
    if (fixedCode) return;
    code = randomBytes(4).toString("hex");
    wrongTries = 0;
    log.info(`\n  Passkey enrolment code: ${code}\n`, { timestamp: true });
  };

  newCode();

  if (fixedCode) log.info("\n  Passkey enrolment code: from ASHIATO_GROCERY_ENROL_CODE\n");

  const checkCode = (given: unknown) => {
    if (typeof given === "string" && given === code) return;

    if (++wrongTries >= MAX_CODE_TRIES) newCode();
    throw new Refused("That isn't the enrolment code from the dev server's terminal.");
  };

  const sweep = (s: Session) => {
    const now = Date.now();

    for (const [k, v] of s.challenges) if (v.expires < now) s.challenges.delete(k);

    for (const [k, v] of s.verified) if (v.expires < now) s.verified.delete(k);

    if (s.registration && s.registration.expires < now) delete s.registration;
  };

  const enrolAllowed = (s: Session) => {
    if (s.running) throw new Refused("You can't create a passkey while an agent run is going.");

    if (s.enrolled) throw new Refused("This session already has a passkey.");
  };

  type Handler = (s: Session, input: Record<string, unknown>, origin: string) => Promise<unknown>;

  const routes: Record<string, Handler> = {
    "/api/session": async (s) => ({ registered: s.enrolled, running: s.running, placed: s.placed }),

    /** The page says when an agent run starts and ends; enrolment is refused while one is going. */
    "/api/run": async (s, input) => {
      s.running = input.running === true;

      return { running: s.running };
    },

    "/api/passkey/register-options": async (s, input) => {
      enrolAllowed(s);
      checkCode(input.code);

      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: RP_ID,
        userName: "shopper",
        userDisplayName: "Shopper",
        attestationType: "none",
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
        excludeCredentials: [...credentials.values()].map((c) => ({ id: c.id })),
      });

      s.registration = { challenge: options.challenge, expires: Date.now() + TTL_MS };

      return options;
    },

    "/api/passkey/register": async (s, input, origin) => {
      const pending = s.registration;
      delete s.registration; // single use, good or bad
      enrolAllowed(s);

      // Only a registration whose options were issued after the code was given gets here.
      if (!pending) throw new Refused("Start again with the enrolment code.");
      let v;

      try {
        v = await verifyRegistrationResponse({
          response: input.response as RegistrationResponseJSON,
          expectedChallenge: pending.challenge,
          expectedOrigin: origin,
          expectedRPID: RP_ID,
          requireUserVerification: true,
        });
      } catch (e) {
        log.error(`[webauthn] registration: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        throw new Refused("The passkey wasn't accepted.");
      }

      if (!v.verified) throw new Refused("The passkey wasn't accepted.");
      credentials.set(v.registrationInfo.credential.id, v.registrationInfo.credential);
      s.enrolled = true;
      newCode(); // one time

      return { registered: true };
    },

    /** WebAuthn request options for one record. The challenge is ours, never the page's nonce. */
    "/api/passkey/auth-options": async (s, input) => {
      const recordId = str(input.recordId, "recordId");
      const content = str(input.content, "content");
      const nonce = str(input.nonce, "nonce");

      if (!credentials.size) throw new Refused("Create a passkey first.");

      const options = await generateAuthenticationOptions({
        rpID: RP_ID,
        allowCredentials: [...credentials.values()].map((c) => ({
          id: c.id,
          ...(c.transports && { transports: c.transports }),
        })),
        userVerification: "required",
        timeout: 60_000,
      });

      while (s.challenges.size >= MAX_CHALLENGES) s.challenges.delete(s.challenges.keys().next().value!);
      s.challenges.set(options.challenge, { recordId, content, nonce, expires: Date.now() + TTL_MS });

      return options;
    },

    /** The site's `verify`: checks the assertion here. Any attempt uses its challenge up. */
    "/api/passkey/verify": async (s, input, origin) => {
      const recordId = str(input.recordId, "recordId");
      const content = str(input.content, "content");
      const nonce = str(input.nonce, "nonce");
      const challenge = challengeOf(input.response);
      const issued = challenge ? s.challenges.get(challenge) : undefined;

      if (challenge) s.challenges.delete(challenge);

      if (!issued) return { ok: false, reason: "Unknown or used challenge" };

      if (issued.recordId !== recordId || issued.content !== content || issued.nonce !== nonce)
        return { ok: false, reason: "Challenge was issued for something else" };

      if (!orderOf(content)) return { ok: false, reason: "Nothing to order" };
      const id = (input.response as { id?: unknown }).id;
      const credential = typeof id === "string" ? credentials.get(id) : undefined;

      if (!credential) return { ok: false, reason: "Unknown passkey" };

      try {
        const v = await verifyAuthenticationResponse({
          response: input.response as AuthenticationResponseJSON,
          expectedChallenge: challenge!,
          expectedOrigin: origin,
          expectedRPID: RP_ID,
          credential,
          requireUserVerification: true,
        });

        if (!v.verified) return { ok: false, reason: "Not verified" };
        credential.counter = v.authenticationInfo.newCounter;
      } catch (e) {
        log.error(`[webauthn] verify: ${e instanceof Error ? e.message : String(e)}`);

        return { ok: false, reason: "Not verified" };
      }

      s.verified.set(recordId, { content, expires: Date.now() + TTL_MS });

      return { ok: true };
    },

    /** Places the order, only with a person's verified assertion for this record. Uses it up. */
    "/api/order": async (s, input) => {
      const recordId = str(input.recordId, "recordId");

      if (placed.has(recordId)) return { placed: true }; // a retry after a lost answer
      const v = s.verified.get(recordId);
      s.verified.delete(recordId);
      const order = v && orderOf(v.content);

      if (!order) throw new Refused("The store needs you to verify this order first.");
      const p: Placed = { recordId, ...order, at: Date.now() };
      placed.set(recordId, p);
      s.placed.push(p);

      return { placed: true };
    },
  };

  /** The session for this request. Only `/api/session` may start one. */
  const sessionFor = (req: IncomingMessage, res: ServerResponse, path: string): Session => {
    const sid = /(?:^|;\s*)ashi_grocery_sid=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
    const found = sid ? sessions.get(sid) : undefined;

    if (found) return found;

    if (path !== "/api/session") throw new Refused("No session. Reload the page.", 401);
    const id = randomUUID();
    const s: Session = { running: false, enrolled: false, challenges: new Map(), verified: new Map(), placed: [] };
    sessions.set(id, s);
    res.setHeader("Set-Cookie", `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict`);

    return s;
  };

  return { routes, sessionFor, sweep };
}

function originOf(server: ViteDevServer): string {
  const port = (server.httpServer?.address() as AddressInfo | null)?.port ?? server.config.server.port;

  return `http://${RP_ID}:${port}`;
}

/** The Vite plugin: mounts the endpoints on the dev server. */
export function webauthn(): Plugin {
  return {
    name: "ashiato-grocery-webauthn",
    configureServer(server) {
      const log = server.config.logger;
      const store = createStore(log);
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        const route = store.routes[path];

        if (!route) return next();
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");

        try {
          const origin = originOf(server);

          if (req.method !== "POST") throw new Refused("Use POST", 405);

          // A cross-site page can't drive these endpoints with the session cookie.
          if (req.headers.origin !== origin) throw new Refused("Wrong origin");
          const s = store.sessionFor(req, res, path);
          store.sweep(s);
          res.end(JSON.stringify(await route(s, await body(req), origin)));
        } catch (e) {
          if (e instanceof Refused) {
            res.statusCode = e.status;
            res.end(JSON.stringify({ error: e.message }));
          } else {
            log.error(`[webauthn] ${path}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
            res.statusCode = 500;
            res.end(JSON.stringify({ error: "The store had a problem. Try again." }));
          }
        }
      });
    },
  };
}
