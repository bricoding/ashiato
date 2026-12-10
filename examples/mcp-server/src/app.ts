/**
 * The sample MCP server (WP9b, D33): one process serving
 *
 * - `/mcp`: MCP over Streamable HTTP, for the agent. Only the person's MCP bearer token gets in;
 *   cookies are never read here.
 * - `/signin`, `/api/*`: the site page's own routes. The only real gate is the HttpOnly,
 *   `SameSite=Strict` cookie that `/signin` issues after the person types the one-time code the
 *   server printed in its terminal. A request with an `Authorization` header is refused on all of
 *   them, so an agent (which can call any localhost URL with its token) reaches none.
 * - `/ashiato/*`: `@ashiato/remote` for that person's ledger, behind the same cookie.
 * - `/history` (the person's runs, newest first) and `/history/<batch>/*` (`remote()` over that run,
 *   opened from the history store with `openBatch`, D49), behind the same cookie. The MCP bearer
 *   token reaches neither.
 * - `/confirm/<id>` (D50): the standalone confirm page. The same page for every id, with no record
 *   content in it: it signs the person in and reads their own ledger through `/ashiato/*`. The link
 *   grants nothing. `POST /api/confirm/<id>/send` ("Send to my phone") writes that link to the
 *   injected `phone` outbox: once per run, a few an hour per person, cookie only.
 *
 * Every other path returns `null`, for the dev server to serve the site page.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { redactValues } from "@ashiato/core";
import type { ChangeRecord, Ledger } from "@ashiato/core";
import { memoryStore, openBatch, receipt } from "@ashiato/history";
import type { HistoryStore } from "@ashiato/history";
import { reviewHtml } from "@ashiato/mcp-app/build";
import { remote } from "@ashiato/remote/server";
import type { RemoteHandler } from "@ashiato/remote/server";
import { ORDER_CANCELLED_OUTCOME, ORDER_REPLACED_NOTE } from "@ashiato/example-grocery/order-guard";
import { capabilities } from "./capability.ts";
import { buildBaselineServer } from "./baseline.ts";
import { buildServer, confirmUrl } from "./mcp.ts";
import { register, registrationOptions } from "./passkey.ts";
import type { Site } from "./passkey.ts";
import { newPerson } from "./people.ts";
import type { Person, PersonConfig } from "./people.ts";
import { CATALOG } from "./store.ts";

export interface AppOptions {
  /** The site page's origin, e.g. "http://localhost:4311". WebAuthn's expected origin, and the only `Origin` person routes accept. */
  origin: string;
  /** WebAuthn RP ID. Default: the origin's host name. */
  rpId?: string;
  people: PersonConfig[];
  /** A run the bridge started ends after this long with no calls. Default 45 s. */
  idleMs?: number;
  /** How long a review panel's capability token lasts. Default 5 minutes. */
  capabilityTtlMs?: number;
  /** The site's name in the panel's link text. */
  siteName?: string;
  /** Serve the agent tools as a shop server without Ashiato would (src/baseline.ts), to compare in a host. Default false. */
  baseline?: boolean;
  log?: (message: string) => void;
  /** The site's clock (ledgers, a pending order's `expiresAt`, receipts). Default `Date.now`. Tests pass a fake one. */
  now?: () => number;
  /** Where full records are kept for later (D49). Default: `memoryStore()`, gone with the process. */
  history?: HistoryStore;
  /**
   * Sends a run's receipt when it ends (D49): plain text and HTML, one link to the history page,
   * never an undo or confirm link. Without it, no receipt is sent. Tests write it to a file.
   */
  outbox?: (mail: Mail) => void | Promise<void>;
  /**
   * Sends the person's phone a message with the confirm link ("Send to my phone", D50). Without it, or
   * for a person with no `phone`, the button is refused. Tests and the sample use a fake. It is never
   * called from the agent's side: the cookie page only.
   */
  phone?: (message: PhoneMessage) => void | Promise<void>;
  /** At most this many phone messages per person in a rolling hour, across runs. Default 3. */
  sendsPerHour?: number;
  /** How long a phone send may take before the page is told it timed out. A timed-out send counts as used. Default 10 s. */
  phoneTimeoutMs?: number;
  /**
   * The HTML of the standalone confirm page, served at `/confirm/<id>` for every id alike (no record
   * content in it). Without it the app serves no such path and leaves it to the dev server.
   */
  confirmPage?: () => string | Promise<string>;
}

/** One message to the person's phone: site-written text and the link only; `to` is the account's own address. */
export interface PhoneMessage {
  to: string;
  text: string;
  link: string;
}

/** One receipt email. `to` is the person's id; the site looks up the address. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface App {
  /** Fetch-style: a `Response`, or `null` for a path this app doesn't serve. */
  fetch(request: Request): Promise<Response | null>;
  person(id: string): Person;
  /** How many runs have a history handler and an opened ledger cached (bounded). For tests and monitoring. */
  stats(): { runRemotes: number; openedRuns: number; phoneRuns: number };
}

const COOKIE = "ashi_mcp_site";
const MAX_BODY = 64 * 1024;
const MAX_CODE_TRIES = 5;

/** After five wrong tries a code is locked this long. It is not rotated, so guessing can't keep replacing the printed code. */
const LOCK_MS = 15 * 60_000;

/** Most /signin requests per minute, right or wrong, from anyone. */
const SIGNIN_PER_MINUTE = 10;
const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const ID = /^[\w-]{1,100}$/;
const HOUR_MS = 60 * 60_000;
const NOTHING_TO_SEND = "There is nothing to send for this order.";

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, "content-type": "application/json; charset=utf-8", ...extra },
  });

const refuse = (status: number, error: string, extra?: Record<string, string>) => json(status, { error }, extra);

const sameText = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);

  return x.length === y.length && timingSafeEqual(x, y);
};

const bearerOf = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
const sidOf = (req: Request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.get("cookie") ?? "")?.[1];

async function readJson(req: Request): Promise<Record<string, unknown> | Response> {
  if ((req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() !== "application/json")
    return refuse(415, "Send JSON.");

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return refuse(413, "Too large.");
  const reader = req.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  for (;;) {
    if (!reader) break;
    const { value, done } = await reader.read();

    if (done) break;
    size += value.byteLength;

    if (size > MAX_BODY) {
      await reader.cancel().catch(() => {});

      return refuse(413, "Too large.");
    }

    chunks.push(value);
  }

  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");

    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* fall through */
  }

  return refuse(400, "Send a JSON object.");
}

/**
 * A one-time code printed in the terminal (or fixed by config, for tests). A new one after each use.
 * Five wrong tries lock it for `LOCK_MS`, fixed or not; a locked code refuses even the right value.
 */
function oneTimeCode(label: string, fixed: string | undefined, log: (m: string) => void) {
  let code = fixed ?? "";
  let wrong = 0;
  let lockedUntil = 0;

  const fresh = () => {
    if (fixed) return;
    code = randomBytes(4).toString("hex");
    log(`  ${label}: ${code}`);
  };

  fresh();
  const locked = () => Date.now() < lockedUntil;

  return {
    locked,
    /** Uses the code up if it matches and isn't locked. */
    take(given: unknown): boolean {
      if (locked()) return false;

      if (typeof given === "string" && code && sameText(given, code)) {
        wrong = 0;
        fresh();

        return true;
      }

      if (++wrong >= MAX_CODE_TRIES) {
        wrong = 0;
        lockedUntil = Date.now() + LOCK_MS;
        log(`  Locked for ${LOCK_MS / 60_000} minutes after ${MAX_CODE_TRIES} wrong tries: ${label}`);
      }

      return false;
    },
    /** Counts a wrong try against this code. */
    miss(): void {
      this.take(undefined);
    },
    matches: (given: unknown) => !locked() && typeof given === "string" && !!code && sameText(given, code),
  };
}

/** At most `max` calls per rolling minute. */
function rateLimit(max: number) {
  let hits: number[] = [];

  return () => {
    const t = Date.now();
    hits = hits.filter((h) => h > t - 60_000);

    if (hits.length >= max) return false;
    hits.push(t);

    return true;
  };
}

const LOCKED = "Too many wrong codes. Try again in 15 minutes.";

export function createApp(opts: AppOptions): App {
  const log = opts.log ?? ((m) => console.log(m));
  const origin = new URL(opts.origin).origin;
  const site: Site = { origin, rpId: opts.rpId ?? new URL(origin).hostname, log };
  const idleMs = opts.idleMs ?? 45_000;
  const caps = capabilities({ ttlMs: opts.capabilityTtlMs ?? 5 * 60_000 });
  const siteName = opts.siteName ?? "Fresh Market";
  const now = opts.now ?? Date.now;
  const history = opts.history ?? memoryStore({ now });

  // The person's own page may see a pending order's frozen `after`, for its ashi-confirm. Nothing else.
  const redact = (r: ChangeRecord) =>
    r.risk === "irreversible" ? { ...redactValues(r), after: r.after } : redactValues(r);

  /** The history page's link for a run: behind the site's sign-in, never an action by itself. */
  const historyHref = (batch: string) => `${origin}/history.html?batch=${encodeURIComponent(batch)}`;

  /** One receipt per run, when it ends, from the ledger's default (redacted) export. */
  function sendReceipts(p: Person, outbox: NonNullable<AppOptions["outbox"]>) {
    const sent = new Set<string>();
    p.ledger.addEventListener("batchend", (e) => {
      const id = (e as CustomEvent<{ id: string }>).detail.id;

      if (sent.has(id)) return;
      sent.add(id);
      const records = p.ledger.export({ batch: id });

      if (!records.some((r) => r.risk !== "read")) return;
      const r = receipt(records, { href: historyHref(id), now: now(), heading: `What your agent did at ${siteName}` });
      Promise.resolve(outbox({ to: p.id, subject: `${siteName}: what your agent did`, ...r })).catch((err) =>
        log(`[receipt] ${String(err)}`),
      );
    });
  }

  const people = new Map<string, Person>();
  const byToken = new Map<string, Person>();
  const signin = new Map<string, ReturnType<typeof oneTimeCode>>();
  const enrol = new Map<string, ReturnType<typeof oneTimeCode>>();

  for (const cfg of opts.people) {
    const p = newPerson(cfg, site, { idleMs, now, history, log });

    if (opts.outbox) sendReceipts(p, opts.outbox);
    people.set(p.id, p);
    byToken.set(cfg.mcpToken, p);
    signin.set(p.id, oneTimeCode(`Sign-in code for ${p.name}`, cfg.signinCode, log));
    enrol.set(p.id, oneTimeCode(`Passkey enrolment code for ${p.name}`, cfg.enrolCode, log));
  }

  const signinAllowed = rateLimit(SIGNIN_PER_MINUTE);
  /** Session id → person id. Sessions live as long as the process. */
  const sessions = new Map<string, string>();

  const personOf = (req: Request) => {
    const sid = sidOf(req);
    const id = sid ? sessions.get(sid) : undefined;

    return id ? people.get(id) : undefined;
  };

  let html: Promise<string> | undefined;

  const panel = () => {
    // `{id}` is the oldest pending order's id, filled in by the panel (packages/mcp-app/src/proxy.ts).
    html ??= reviewHtml({
      siteName,
      confirmHref: confirmUrl(origin, "{id}"),
      reviewHref: `${origin}/`,
      cancelledOnUndo: ORDER_CANCELLED_OUTCOME,
      replacedByChange: ORDER_REPLACED_NOTE,
    });
    html.catch(() => {
      html = undefined;
    });

    return html;
  };

  const ashiato = remote((req) => personOf(req)?.ledger, {
    prefix: "/ashiato",
    origins: [origin],
    authorize: (req) => !!personOf(req),
    redact,
  });

  /** Most runs kept open (handlers and opened ledgers); the least recently used is dropped past it. */
  const MAX_OPEN_RUNS = 64;

  const remember = <V>(m: Map<string, V>, key: string, value: V) => {
    m.delete(key);
    m.set(key, value);

    while (m.size > MAX_OPEN_RUNS) m.delete(m.keys().next().value!);
  };

  /** Whether this run is the person's: in their live ledger, or stored under them. */
  const owns = async (p: Person, batch: string) =>
    p.ledger.export({ batch }).length > 0 || (await history.batch(batch))?.person === p.id;

  /**
   * The ledger for one of the person's runs (call only after `owns`): the live one while it still holds
   * the run, else one opened from the history store (once, then reused, so every page of that run shares
   * its locks; a ledger dropped from the bounded cache is opened again on the next request).
   */
  const opened = new Map<string, Promise<Ledger | null>>();

  const runLedger = (p: Person, batch: string): Promise<Ledger | null> => {
    if (p.ledger.export({ batch }).length) return Promise.resolve(p.ledger);
    const key = `${p.id} ${batch}`;
    let l = opened.get(key);

    if (!l) {
      l = openBatch(history, batch, p.equip, { person: p.id, ...p.ledgerOptions() }).catch((err) => {
        log(`[history] ${String(err)}`);

        return null;
      });
      void l.then((x) => {
        if (!x) opened.delete(key);
      });
    }

    remember(opened, key, l);

    return l;
  };

  /** One remote() per run, under /history/<batch>, made only for a signed-in person who owns the run. */
  const runRemotes = new Map<string, RemoteHandler>();

  const runRemote = (batch: string) => {
    let h = runRemotes.get(batch);

    if (!h) {
      h = remote(
        async (req) => {
          const p = personOf(req);

          return p && (await owns(p, batch)) ? runLedger(p, batch) : null;
        },
        {
          prefix: `/history/${batch}`,
          origins: [origin],
          authorize: (req) => !!personOf(req),
          redact,
        },
      );
    }

    remember(runRemotes, batch, h);

    return h;
  };

  const mcp = createMcpHandler(
    (ctx) => {
      const p = people.get(ctx.authInfo?.clientId ?? "");

      if (!p) throw new Error("No person for this token.");

      return opts.baseline ? buildBaselineServer(p, siteName) : buildServer(p, caps, panel, siteName, origin, log);
    },
    { onerror: (e) => log(`[mcp] ${e.message}`) },
  );

  /**
   * The site page's own routes: never an `Authorization` header (an agent's or API credential), only
   * this site's page (same-origin fetch metadata or `Origin`), and JSON for POSTs.
   */
  const firstParty = (req: Request): Response | null => {
    if (req.headers.has("authorization"))
      return refuse(403, "Agent and API credentials are not accepted here. Use the person's own page.");
    const fetchSite = req.headers.get("sec-fetch-site");
    const from = req.headers.get("origin");

    if (fetchSite !== null && fetchSite !== "same-origin") return refuse(403, "Cross-site requests are refused.");

    if (from !== null && from !== origin) return refuse(403, "Cross-origin requests are refused.");

    if (fetchSite === null && from === null) return refuse(403, "Only a browser page on this site may call this.");

    return null;
  };

  /** Runs a phone message went out for (`person batch`), and when each person's recent ones did. Reserved before the send, so two requests at once can't both pass. */
  const sentFor = new Map<string, { person: Person; batch: string }>();
  const recentSends = new Map<string, { at: number }[]>();
  const sendsPerHour = opts.sendsPerHour ?? 3;

  async function sendToPhone(p: Person, id: string): Promise<Response> {
    if (!opts.phone || !p.phone) return refuse(409, "Sending to your phone isn't set up on your account.");
    p.ledger.current(); // sweeps: an order past `expiresAt` is expired here too
    const r = p.ledger.get(id);

    // Unknown, another person's (their ledger isn't this one), decided and expired all answer alike.
    if (
      !r ||
      r.risk !== "irreversible" ||
      r.status !== "pending" ||
      (r.expiresAt !== undefined && now() >= r.expiresAt)
    )
      return refuse(404, NOTHING_TO_SEND);

    // A run with no undecided order left can't be messaged anyway: forget it. One with any pending stays remembered.
    for (const [k, run] of sentFor) {
      if (
        !run.person.ledger.export({ batch: run.batch }).some((x) => x.risk === "irreversible" && x.status === "pending")
      )
        sentFor.delete(k);
    }

    const runKey = `${p.id} ${r.batch}`;

    if (sentFor.has(runKey)) return refuse(429, "A link is already being sent, or was sent, for this run.");
    const t = now();
    const recent = (recentSends.get(p.id) ?? []).filter((s) => s.at > t - HOUR_MS);

    if (recent.length >= sendsPerHour)
      return refuse(429, "Too many links sent to your phone this hour. Try again later.", { "retry-after": "3600" });
    const slot = { at: t };
    sentFor.set(runKey, { person: p, batch: r.batch });
    recent.push(slot);
    recentSends.set(p.id, recent);
    const total = (r.after as { total?: unknown } | undefined)?.total;
    const link = confirmUrl(origin, r.id);
    const amount = typeof total === "number" ? ` for $${total.toFixed(2)}` : "";
    const timedOut = Symbol("timed out");
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const sending = Promise.resolve(
        opts.phone({
          to: p.phone,
          link,
          text: `${siteName}: your agent prepared an order${amount}. It is not placed yet. Open ${link} on your phone, sign in and confirm with your passkey.`,
        }),
      );

      const done = await Promise.race([
        sending.then(() => undefined),
        new Promise<symbol>((r) => {
          timer = setTimeout(() => r(timedOut), opts.phoneTimeoutMs ?? 10_000);
        }),
      ]);

      if (done === timedOut) {
        // It may still go out, so the run's one and the hour's stay used.
        sending.catch(() => {});
        log("[phone] the send timed out");

        return refuse(
          504,
          "Sending to your phone is taking too long. It may still arrive. Check your phone before trying again.",
        );
      }
    } catch (err) {
      // A failed send uses up neither the run's one nor the hour's.
      sentFor.delete(runKey);
      recentSends.set(
        p.id,
        (recentSends.get(p.id) ?? []).filter((s) => s !== slot),
      );
      log(`[phone] ${String(err)}`);

      return refuse(502, "Couldn't send to your phone. Try again.");
    } finally {
      clearTimeout(timer);
    }

    return json(200, { sent: true });
  }

  type Route = {
    method: "GET" | "POST";
    signedIn: boolean;
    run(req: Request, p: Person | undefined, body: Record<string, unknown>): Promise<Response> | Response;
  };

  const routes: Record<string, Route> = {
    "/signin": {
      method: "POST",
      signedIn: false,
      run: (_req, _p, body) => {
        if (!signinAllowed()) return refuse(429, "Too many sign-in attempts. Wait a minute.", { "retry-after": "60" });

        // A wrong code counts against every person's code, so guessing stays bounded; a lock covers them all.
        if ([...signin.values()].some((c) => c.locked())) return refuse(429, LOCKED);
        const id = [...signin].find(([, code]) => code.matches(body.code))?.[0];

        if (!id) {
          for (const code of signin.values()) code.miss();

          return refuse(403, "That isn't the sign-in code from the server's terminal.");
        }

        signin.get(id)!.take(body.code);
        const sid = randomBytes(24).toString("base64url");
        sessions.set(sid, id);

        return json(
          200,
          { signedIn: true, name: people.get(id)!.name },
          { "set-cookie": `${COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Strict` },
        );
      },
    },
    "/signout": {
      method: "POST",
      signedIn: false,
      run: (req) => {
        const sid = sidOf(req);

        if (sid) sessions.delete(sid);

        return json(
          200,
          { signedIn: false },
          { "set-cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` },
        );
      },
    },
    "/api/session": {
      method: "GET",
      signedIn: false,
      run: (_req, p) =>
        json(
          200,
          p
            ? {
                signedIn: true,
                name: p.name,
                passkey: p.passkeys.credentials.size > 0,
                running: !!p.ledger.batch?.running,
              }
            : { signedIn: false },
        ),
    },
    "/history": {
      method: "GET",
      signedIn: true,
      run: async (req, p) => {
        const before = Number(new URL(req.url).searchParams.get("before")) || undefined;
        const runs = await history.list({ person: p!.id, limit: 20, ...(before && { before }) });

        return json(200, { runs: runs.map((r) => ({ ...r, href: historyHref(r.id) })) });
      },
    },
    "/api/cart": {
      method: "GET",
      signedIn: true,
      run: (_req, p) =>
        json(200, {
          lines: p!.cart.lines().map((l) => ({ ...l, ...CATALOG[l.sku]! })),
          placed: [...p!.cart.placed.values()],
        }),
    },
    "/api/passkey/register-options": {
      method: "POST",
      signedIn: true,
      run: async (_req, p, body) => {
        if (p!.ledger.batch?.running) return refuse(409, "You can't create a passkey while an agent run is going.");
        const code = enrol.get(p!.id)!;

        if (code.locked()) return refuse(429, LOCKED);

        if (!code.take(body.code)) return refuse(403, "That isn't the enrolment code from the server's terminal.");

        return json(200, await registrationOptions(site, p!.passkeys, p!));
      },
    },
    "/api/passkey/register": {
      method: "POST",
      signedIn: true,
      run: async (_req, p, body) => {
        if (p!.ledger.batch?.running) {
          delete p!.passkeys.registration;

          return refuse(409, "You can't create a passkey while an agent run is going.");
        }

        if (!(await register(site, p!.passkeys, body.response)))
          return refuse(403, "The passkey wasn't accepted. Start again with the enrolment code.");

        return json(200, { registered: true });
      },
    },
  };

  async function fetch(req: Request): Promise<Response | null> {
    const path = new URL(req.url).pathname;

    if (path === "/mcp") {
      // The agent's door: its bearer token only. Cookies are never read here.
      const token = bearerOf(req);
      const p = token ? byToken.get(token) : undefined;

      if (!p)
        return refuse(401, "A valid MCP bearer token is required.", {
          "www-authenticate": 'Bearer realm="ashiato-mcp"',
        });
      // A browser page on another site (DNS rebinding included) never gets in, token or not.
      const from = req.headers.get("origin");

      if (from !== null && from !== origin) return refuse(403, "Cross-origin requests are refused.");

      return mcp.fetch(req, { authInfo: { token: token!, clientId: p.id, scopes: [] } });
    }

    if (path === "/ashiato" || path.startsWith("/ashiato/")) {
      // remote() refuses an Authorization header itself; checked here too so no route depends on that alone.
      if (req.headers.has("authorization"))
        return refuse(403, "Agent and API credentials are not accepted here. Use the person's own page.");

      return ashiato(req);
    }

    const run = /^\/history\/([\w-]{1,100})(\/.*)?$/.exec(path);

    if (run) {
      // Like /ashiato: the person's cookie only. No agent or API credential reaches a stored run.
      if (req.headers.has("authorization"))
        return refuse(403, "Agent and API credentials are not accepted here. Use the person's own page.");
      // Sign-in and ownership first: nothing is opened, cached or read from the store for anyone else.
      const p = personOf(req);

      if (!p) return refuse(403, "Sign in first.");

      if (!(await owns(p, run[1]!))) return refuse(404, "Not found.");

      return (await runRemote(run[1]!)(req)) ?? refuse(404, "Not found.");
    }

    const confirmPath = /^\/confirm\/([^/]*)$/.exec(path);

    if (confirmPath && opts.confirmPage) {
      if (req.method.toUpperCase() !== "GET") return refuse(405, "Method not allowed.", { allow: "GET" });

      if (req.headers.has("authorization"))
        return refuse(403, "Agent and API credentials are not accepted here. Use the person's own page.");

      if (!ID.test(confirmPath[1]!)) return refuse(404, "Not found.");

      // The same page for every id: nothing about any record is in it, and the link grants nothing.
      return new Response(await opts.confirmPage(), {
        headers: {
          ...HEADERS,
          "content-type": "text/html; charset=utf-8",
          "referrer-policy": "no-referrer",
          "content-security-policy": "frame-ancestors 'none'",
        },
      });
    }

    const sendPath = /^\/api\/confirm\/([^/]*)\/send$/.exec(path);

    if (sendPath) {
      if (req.method.toUpperCase() !== "POST") return refuse(405, "Method not allowed.", { allow: "POST" });
      const bad = firstParty(req);

      if (bad) return bad;
      const p = personOf(req);

      if (!p) return refuse(401, "Sign in first.");

      if (!ID.test(sendPath[1]!)) return refuse(404, NOTHING_TO_SEND);

      return sendToPhone(p, sendPath[1]!);
    }

    const route = routes[path];

    if (!route) return null;

    if (req.method.toUpperCase() !== route.method) return refuse(405, "Method not allowed.", { allow: route.method });
    const bad = firstParty(req);

    if (bad) return bad;
    const p = personOf(req);

    if (route.signedIn && !p) return refuse(401, "Sign in first.");
    let body: Record<string, unknown> = {};

    if (route.method === "POST") {
      const b = await readJson(req);

      if (b instanceof Response) return b;
      body = b;
    }

    return route.run(req, p, body);
  }

  return {
    fetch,
    stats: () => ({ runRemotes: runRemotes.size, openedRuns: opened.size, phoneRuns: sentFor.size }),
    person: (id) => {
      const p = people.get(id);

      if (!p) throw new Error(`No person ${id}`);

      return p;
    },
  };
}
