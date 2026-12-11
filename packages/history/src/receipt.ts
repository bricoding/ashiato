import type { ChangeRecord } from "@ashiato/core";

export interface WordOptions {
  /** Default `Date.now()`. Decides "until", "expired" and "no longer". */
  now?: number;
  /** How a date reads. Default: "3 December" (en-GB, UTC). */
  date?(ms: number): string;
  /** The batch is final (a record in it was confirmed): applied records can no longer be undone. */
  final?: boolean;
}

export interface ReceiptOptions extends Omit<WordOptions, "final"> {
  /** The site's history page, behind its own sign-in. The receipt's only link. http(s) only. */
  href: string;
  /** Default "What your agent did". */
  heading?: string;
  /** The link's text, saying where it goes. Default "See and undo these changes on your account". */
  linkText?: string;
  /** "You asked: …" line per run. Default: `You asked: "<intent>"`. */
  asked?(intent: string): string;
  /** Default "Your agent didn't change anything." */
  nothing?: string;
  /** The site's words for a record's state. Gets the default words second. Never say done for what isn't. */
  state?(record: ChangeRecord, defaults: string): string;
}

export interface Receipt {
  /** Plain text: carries everything on its own. */
  text: string;
  /** Semantic HTML (headings, one list per run, state as words), no styles, no images. */
  html: string;
}

const UTC_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * A record's state as words, for places with no script (email, a printed receipt). Anything not done
 * says "not done".
 */
export function stateWords(r: ChangeRecord, opts: WordOptions = {}): string {
  const now = opts.now ?? Date.now();
  const date = opts.date ?? ((ms: number) => UTC_DAY.format(ms));
  const expired = r.expiresAt !== undefined && now > r.expiresAt;

  switch (r.status) {
    case "done":
      return "Looked up, nothing changed";
    case "applied":
      if (opts.final || (r.reversibleUntil !== undefined && now > r.reversibleUntil))
        return "Done. Can no longer be undone";

      return r.reversibleUntil !== undefined
        ? `Done. Can be undone until ${date(r.reversibleUntil)}`
        : "Done. Can be undone";
    case "reverting":
      return "Being undone, not finished";
    case "reverted":
      return "Undone";
    case "pending":
    case "confirming":
      if (expired) return "Expired, not done";

      return r.expiresAt !== undefined
        ? `Waiting for you, not done. Expires ${date(r.expiresAt)}`
        : "Waiting for you, not done";
    case "confirmed":
      return "Done. Confirmed";
    case "declined":
      return "Declined, not done";
    case "failed":
      return expired ? "Expired, not done" : "Failed, not done";
    case "expired":
      return "Expired, not done";
  }
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c]!);

/** Runs in record order, each with its records that aren't reads. */
function runs(records: ChangeRecord[]) {
  const by = new Map<string, ChangeRecord[]>();

  for (const r of [...records].sort((a, b) => a.seq - b.seq)) {
    if (!by.has(r.batch)) by.set(r.batch, []);
    by.get(r.batch)!.push(r);
  }

  return [...by.values()]
    .map((rs) => ({
      intent: rs[0]!.intent,
      final: rs.some((r) => r.status === "confirmed"),
      shown: rs.filter((r) => r.risk !== "read"),
    }))
    .filter((run) => run.shown.length);
}

/**
 * A receipt for email and other places with no script: every non-read record's summary and its state
 * in words, and one link to the site's history page. Never a one-click undo or confirm: mail scanners
 * and link previews fetch links. Text is site-written, with generic defaults.
 */
export function receipt(records: ChangeRecord[], opts: ReceiptOptions): Receipt {
  let url: URL;

  try {
    url = new URL(opts.href);
  } catch {
    throw new Error("receipt needs the site's history page as an absolute http(s) URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("receipt needs an http(s) link");
  const heading = opts.heading ?? "What your agent did";
  const linkText = opts.linkText ?? "See and undo these changes on your account";
  const asked = opts.asked ?? ((intent: string) => `You asked: "${intent}"`);

  const words = (r: ChangeRecord, final: boolean) => {
    const d = stateWords(r, { now: opts.now, date: opts.date, final });

    return opts.state ? opts.state(r, d) : d;
  };

  const all = runs(records);
  const text: string[] = [heading, ""];
  const html: string[] = [`<h1>${escape(heading)}</h1>`];

  if (!all.length) {
    const nothing = opts.nothing ?? "Your agent didn't change anything.";
    text.push(nothing, "");
    html.push(`<p>${escape(nothing)}</p>`);
  }

  for (const run of all) {
    const line = asked(run.intent);
    text.push(line, "");
    html.push(`<h2>${escape(line)}</h2>`, "<ul>");

    for (const r of run.shown) {
      const w = words(r, run.final);
      text.push(`- ${r.summary}: ${w}`);
      html.push(`<li>${escape(r.summary)}: ${escape(w)}</li>`);
    }

    text.push("");
    html.push("</ul>");
  }

  text.push(`${linkText}: ${url.href}`);
  html.push(`<p><a href="${escape(url.href)}">${escape(linkText)}</a></p>`);

  return { text: text.join("\n"), html: html.join("\n") };
}

export interface ReceiptFailure {
  check: "receipt-record" | "receipt-state" | "receipt-one-link";
  message: string;
  id?: string;
}

/**
 * Checks a receipt against the records it reports (D54): each non-read record's summary appears in
 * the plain text, with its state words on the same line, and there is exactly one link. Pass the
 * same `now`, `date` and `state` the receipt was made with.
 */
export function receiptCheck(
  r: Receipt,
  records: ChangeRecord[],
  opts: Omit<ReceiptOptions, "href"> = {},
): ReceiptFailure[] {
  const failures: ReceiptFailure[] = [];
  const lines = r.text.split("\n");

  for (const run of runs(records)) {
    for (const rec of run.shown) {
      const line = lines.find((l) => l.includes(rec.summary));

      if (!line) {
        failures.push({ check: "receipt-record", id: rec.id, message: `"${rec.summary}" is not in the text` });
        continue;
      }

      const d = stateWords(rec, { now: opts.now, date: opts.date, final: run.final });
      const w = opts.state ? opts.state(rec, d) : d;

      if (!line.includes(w))
        failures.push({ check: "receipt-state", id: rec.id, message: `"${rec.summary}" does not say "${w}"` });
    }
  }

  const links = (r.html.match(/<a\b/gi) ?? []).length;
  const urls = (r.text.match(/https?:\/\//g) ?? []).length;

  if (links !== 1 || urls !== 1)
    failures.push({
      check: "receipt-one-link",
      message: `${links} links in the HTML and ${urls} in the text; a receipt has exactly one`,
    });

  return failures;
}
