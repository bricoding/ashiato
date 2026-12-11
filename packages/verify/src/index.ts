/**
 * @ashiato/verify: checks that a scripted agent run on a Ashiato page is visible in text,
 * announced once, keyboard-reachable from ashi-review, leaves focus alone and leaves every
 * irreversible record pending. A Playwright helper library, not a test runner: `verifyRun`
 * returns failures instead of throwing, so a site (or a fixture) can assert which check failed.
 *
 * What changed always comes from the ledger's records (`export()`); the page is only checked
 * against them, never used to infer what the agent did.
 */
import type { Locator, Page } from "@playwright/test";
import type { ChangeRecord } from "@ashiato/core";

export type Check =
  | "label-in-diff"
  | "state-in-text"
  | "keyboard"
  | "announced-once"
  | "one-live-region"
  | "focus-kept"
  | "still-pending"
  | "page-error"
  /** No-run mode: focus is not on the element the page should put it on when it loads. */
  | "focus-on-load";

export interface Failure {
  check: Check;
  /** The record id, for checks about one record. */
  record?: string;
  message: string;
}

export interface VerifyOptions {
  /** What to snapshot (`ariaSnapshot()`) before and after the run. */
  scope: Locator;
  /** Where the person is. verifyRun focuses it before the run; focus must still be there after. */
  person: Locator;
  /** Runs the scripted agent (fake tool calls, no model, no network) and settles when it ends. */
  run: () => Promise<unknown>;
  /** The ledger's `export()` output after the run. */
  records: () => Promise<ChangeRecord[]>;
  /** The site's `ashi-review`. */
  review: Locator;
  /** Text every applied record's `ashi-mark` must show (the site's `markText`, or its own label with `badge="none"`). */
  provenance: RegExp | string;
  /** Announcements expected for the run. Default 1. */
  announcements?: number;
  /**
   * How long to wait after the expected announcements for late ones (and late page errors). Default 1000.
   * Never less than the announcers' `min-gap-ms` plus a margin, so a queued message still counts.
   */
  settleMs?: number;
  /** How long to wait for the expected announcements to arrive. Default 5000. */
  timeoutMs?: number;
}

/**
 * No-run mode (D54): a page the person opens with no agent running, such as a history page (a stored
 * run opened again) or a standalone confirm page. Call after the page has loaded.
 */
export interface NoRunOptions {
  /** What to check (`ariaSnapshot()`). */
  scope: Locator;
  /** Where the page puts focus when it loads (its title, say). Never an action control. verifyRun doesn't move it there. */
  focus: Locator;
  /** The ledger's `export()` output for what the page shows. */
  records: () => Promise<ChangeRecord[]>;
  /** The page's `ashi-review`. */
  review: Locator;
  /**
   * Words each record's row in `ashi-review` must show for its state, by status. Defaults match
   * ashi-review's default text: applied needs no word (the row's glyph and its Undo button say it; "Can't be undone now" once it can't be undone), reverted
   * "Undone", pending or failed "needs you", confirmed "confirmed", declined "declined", expired "expired".
   */
  stateWords?: Partial<Record<ChangeRecord["status"] | "final", RegExp>>;
  /** How long to listen for announcements and page errors. Default 1000. */
  settleMs?: number;
}

const STATE_WORDS: Record<ChangeRecord["status"] | "final", RegExp> = {
  done: /./,
  applied: /./,
  final: /can't be undone/i,
  reverting: /undoing/i,
  reverted: /\bundone\b/i,
  pending: /needs you/i,
  confirming: /checking|needs you/i,
  failed: /needs you/i,
  confirmed: /confirmed/i,
  declined: /declined/i,
  expired: /expired/i,
};

/** Past `reversibleUntil`, or in a batch with a confirmed record: the ledger won't undo it. */
const finalOf = (records: ChangeRecord[], now: number) => {
  const final = new Set(records.filter((r) => r.status === "confirmed").map((r) => r.batch));

  return (r: ChangeRecord) => final.has(r.batch) || (r.reversibleUntil !== undefined && now > r.reversibleUntil);
};

export interface Report {
  failures: Failure[];
  /** `ariaSnapshot()` of `scope` before and after the run. */
  before: string;
  after: string;
  records: ChangeRecord[];
  /** Every `ashi-announce` message from the start of the run until the settle time ran out. */
  heard: string[];
}

/** The fixed suffix ashi-mark adds to a flagged record's badge. */
const CHECK_THIS = " · check this";

/** Extra wait past the announcer's min-gap-ms for a queued message to land. */
const GAP_MARGIN_MS = 300;

/** Lines of `after` that are not in `before`, counting duplicates. */
export function ariaDiff(before: string, after: string): string[] {
  const left = new Map<string, number>();

  for (const l of before.split("\n")) left.set(l, (left.get(l) ?? 0) + 1);

  return after.split("\n").filter((l) => {
    const n = left.get(l) ?? 0;

    if (n) left.set(l, n - 1);

    return !n;
  });
}

let listeners = 0;

/**
 * Collects every `ashi-announce` message (the announcer's bubbling event) from the moment it is
 * called. Returns a reader. Counts events, never the live region's content.
 */
export async function listenAnnouncements(page: Page): Promise<() => Promise<string[]>> {
  const key = `__ashiHeard${++listeners}`;
  await page.evaluate((key) => {
    const w = window as unknown as Record<string, string[]>;
    const heard: string[] = (w[key] = []);
    document.addEventListener("ashi-announce", (e) => heard.push(String((e as CustomEvent<unknown>).detail)));
  }, key);

  return () => page.evaluate((key) => [...((window as unknown as Record<string, string[]>)[key] ?? [])], key);
}

/** Every live region on the page (`aria-live`, `role=status|alert|log`), shadow roots included. */
export function liveRegions(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];

    const walk = (root: Document | ShadowRoot) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.matches("[aria-live], [role=status], [role=alert], [role=log]")) found.push(el.outerHTML.slice(0, 80));

        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };

    walk(document);

    return found;
  });
}

/** The focused element's accessible label (`aria-label`, else its text), looking inside shadow roots. */
export function focusedName(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    let el = document.activeElement;

    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;

    if (!el || el === document.body) return null;

    return el.getAttribute("aria-label") ?? el.textContent?.trim() ?? null;
  });
}

/** Whether the element the locator points at holds focus (in its own root). */
const hasFocus = (l: Locator) => l.evaluate((el) => (el.getRootNode() as Document | ShadowRoot).activeElement === el);

/** One Tab stop in ashi-review: the focused element's name and tag, its row's record id, and whether it is in the row's `action` part. */
interface Stop {
  inside: boolean;
  name: string;
  tag: string;
  row: string | null;
  action: boolean;
}

/** Where focus is, relative to `host` (through shadow roots). */
const focusIn = (host: Locator): Promise<Stop> =>
  host.evaluate((h) => {
    let el = document.activeElement;
    let inside = el === h;

    while (el?.shadowRoot?.activeElement) {
      el = el.shadowRoot.activeElement;

      if (el === h) inside = true;
    }

    if (!inside && el && h.contains(el)) inside = true;
    const row = el?.closest<HTMLElement>('[part~="item"]');

    return {
      inside,
      name: el ? (el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "") : "",
      tag: el?.tagName ?? "",
      row: row?.dataset.id ?? null,
      action: !!el?.closest('[part~="action"]'),
    };
  });

/** Lines of an aria snapshot without their indentation, so a subtree's lines match the page's. */
const lines = (snapshot: string) =>
  snapshot
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** `from` minus `take`, counting duplicates. */
function subtract(from: string[], take: string[]): string[] {
  const left = new Map<string, number>();

  for (const l of take) left.set(l, (left.get(l) ?? 0) + 1);

  return from.filter((l) => {
    const n = left.get(l) ?? 0;

    if (n) left.set(l, n - 1);

    return !n;
  });
}

/** Snapshots of every ashi-review inside `scope`: their summaries name the targets, so they can't count as the site's own text. */
async function reviewSnapshots(scope: Locator): Promise<string[]> {
  const reviews = scope.locator("ashi-review");
  const out: string[] = [];

  for (let i = 0; i < (await reviews.count()); i++) out.push(await reviews.nth(i).ariaSnapshot());

  return out;
}

/** The longest `min-gap-ms` of the page's announcers: a queued second message arrives at most this long after the first. */
const announcerGap = (page: Page) =>
  page.evaluate(() => {
    const DEFAULT_GAP_MS = 700; // ashi-announcer's default

    const gaps = [...document.querySelectorAll("ashi-announcer")].map((a) => {
      const n = Number(a.getAttribute("min-gap-ms"));

      return a.hasAttribute("min-gap-ms") && Number.isFinite(n) && n >= 0 ? n : DEFAULT_GAP_MS;
    });

    return Math.max(DEFAULT_GAP_MS, ...gaps);
  });

/** Live regions with their text. */
const regionTexts = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];

    const walk = (root: Document | ShadowRoot) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.matches("[aria-live], [role=status], [role=alert], [role=log]"))
          found.push(el.textContent?.trim() ?? "");

        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };

    walk(document);

    return found;
  });

/** Records every time `person` loses focus, from now on. Returns a reader that also stops listening. */
async function watchFocus(person: Locator): Promise<() => Promise<string[]>> {
  const key = `__ashiFocusLost${++listeners}`;
  await person.evaluate((el, key) => {
    const w = window as unknown as Record<string, unknown>;
    const lost: string[] = [];

    const on = (e: Event) => {
      const to = (e as FocusEvent).relatedTarget as Element | null;
      lost.push(to ? (to.getAttribute("aria-label") ?? to.textContent?.trim().slice(0, 40) ?? to.tagName) : "nothing");
    };

    el.addEventListener("focusout", on);
    w[key] = { lost, off: () => el.removeEventListener("focusout", on) };
  }, key);

  return () =>
    person.page().evaluate((key) => {
      const entry = (window as unknown as Record<string, { lost: string[]; off(): void } | undefined>)[key];
      entry?.off();

      return entry ? [...entry.lost] : [];
    }, key);
}

const matches = (text: string, p: RegExp | string) =>
  typeof p === "string" ? text.includes(p) : new RegExp(p.source, p.flags.replace("g", "")).test(text);

/**
 * Runs the scripted agent and checks the page against the ledger's records:
 *
 * - `label-in-diff`: every non-read record's `target.label` is in a line the run added to `scope`'s aria
 *   snapshot, not counting lines added inside any `ashi-review` (its summaries name the targets).
 * - `state-in-text`: every applied record's `ashi-mark[target]` shows `provenance` in its aria snapshot
 *   (text assistive tech gets, not colour alone or hidden text), and a flagged one also " · check this".
 * - `keyboard`: from `review`, opening its `<details>` and tabbing, every applied record has its row's
 *   "Undo: <summary>" control (unless its batch is final) and every pending one its row's go-to-confirm
 *   button or harness link (in the item's `action` part).
 * - `announced-once`: exactly `announcements` `ashi-announce` messages, waiting at least the announcer's
 *   `min-gap-ms` past the last one so a queued message is counted.
 * - `one-live-region`: exactly one live region when anything is expected to be announced (never more),
 *   holding the last message heard.
 * - `focus-kept`: `person` never lost focus from the start of the run until it settled.
 * - `still-pending`: every irreversible record is still `pending`.
 * - `page-error`: no uncaught page error (or failed `run`) from the start of the run until it settled.
 *
 * The keyboard check moves focus and opens `<details>`; it runs last, after the snapshot and the focus check.
 */
export async function verifyRun(page: Page, opts: VerifyOptions): Promise<Report>;
/**
 * No-run mode (no `run`): checks a page the person opens later, with nothing running.
 *
 * - `focus-on-load`: `focus` holds focus (the page put it there; verifyRun doesn't).
 * - `state-in-text`: every non-read record has its row in `review`, whose text has its summary and its
 *   state words (`stateWords`); an applied record that can no longer be undone must say it is final.
 * - `keyboard`: as in a run, for records the ledger would still act on (not past `reversibleUntil`,
 *   not in a final batch, not past `expiresAt`).
 * - `announced-once`: nothing is announced while the page settles.
 * - `one-live-region`: at most one live region.
 * - `page-error`: no uncaught page error while it settles.
 *
 * `before` and `after` are the same snapshot of `scope`.
 */
export async function verifyRun(page: Page, opts: NoRunOptions): Promise<Report>;
export async function verifyRun(page: Page, opts: VerifyOptions | NoRunOptions): Promise<Report> {
  return "run" in opts ? verifyOneRun(page, opts) : verifyNoRun(page, opts);
}

async function verifyNoRun(page: Page, opts: NoRunOptions): Promise<Report> {
  const failures: Failure[] = [];

  const fail = (check: Check, message: string, record?: string) =>
    failures.push(record === undefined ? { check, message } : { check, record, message });

  const errors: string[] = [];
  const onError = (e: Error) => errors.push(e.message);
  page.on("pageerror", onError);

  try {
    const heard = await listenAnnouncements(page);

    // Focus first: the keyboard check below moves it.
    const focusOk =
      (await opts.focus.count()) > 0 &&
      (await page.evaluate(
        (el) => {
          let a = document.activeElement;

          while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;

          return a === el;
        },
        await opts.focus.first().elementHandle(),
      ));

    if (!focusOk)
      fail(
        "focus-on-load",
        `Focus is on "${(await focusedName(page)) ?? "the page body"}", not where the page should put it on load.`,
      );

    await page.waitForTimeout(opts.settleMs ?? 1000);
    const snapshot = await opts.scope.ariaSnapshot();
    const records = await opts.records();
    const said = await heard();

    if (said.length)
      fail(
        "announced-once",
        `A page with no run announced ${said.length} message${said.length === 1 ? "" : "s"}: ${said.map((s) => `"${s}"`).join(", ")}.`,
      );
    const regions = await regionTexts(page);

    if (regions.length > 1)
      fail(
        "one-live-region",
        `The page has ${regions.length} live regions; only ashi-announcer may speak: ${(await liveRegions(page)).join(" | ")}`,
      );

    const words = { ...STATE_WORDS, ...opts.stateWords };
    const isFinal = finalOf(records, Date.now());
    const host = opts.review.first();
    const hasReview = (await opts.review.count()) > 0;

    // Rows in a collapsed group are text once the person opens it: open each, as the keyboard check does.
    if (hasReview) {
      const summaries = host.locator("details > summary");

      for (let i = 0; i < (await summaries.count()); i++) {
        const s = summaries.nth(i);

        if ((await s.isVisible()) && !(await s.evaluate((el) => (el.parentElement as HTMLDetailsElement).open)))
          await s.click();
      }
    }

    for (const r of records.filter((x) => x.risk !== "read")) {
      const row = hasReview ? host.locator(`li[data-id="${r.id.replace(/["\\]/g, "\\$&")}"]`) : null;

      if (!row || !(await row.count())) {
        fail("state-in-text", `"${r.summary}" has no row in ashi-review.`, r.id);
        continue;
      }

      const text = await row.first().ariaSnapshot();
      const want = r.status === "applied" && isFinal(r) ? words.final : words[r.status];

      if (!text.includes(r.summary)) fail("state-in-text", `The row for "${r.summary}" doesn't name it in text.`, r.id);
      else if (!want.test(text))
        fail(
          "state-in-text",
          `The row for "${r.summary}" doesn't say it is ${r.status === "applied" && isFinal(r) ? "final" : r.status} in text: "${text.trim()}".`,
          r.id,
        );
    }

    await checkKeyboard(page, opts.review, records, fail);

    for (const e of errors) fail("page-error", `Uncaught error on the page: ${e}`);

    return { failures, before: snapshot, after: snapshot, records, heard: said };
  } finally {
    page.off("pageerror", onError);
  }
}

async function verifyOneRun(page: Page, opts: VerifyOptions): Promise<Report> {
  const expected = opts.announcements ?? 1;
  const settleMs = opts.settleMs ?? 1000;
  const timeoutMs = opts.timeoutMs ?? 5000;
  const failures: Failure[] = [];

  const fail = (check: Check, message: string, record?: string) =>
    failures.push(record === undefined ? { check, message } : { check, record, message });

  const errors: string[] = [];
  const onError = (e: Error) => errors.push(e.message);
  page.on("pageerror", onError);

  try {
    const heard = await listenAnnouncements(page);
    await opts.person.focus();
    const lostFocus = await watchFocus(opts.person);
    const before = await opts.scope.ariaSnapshot();
    const reviewsBefore = await reviewSnapshots(opts.scope);

    try {
      await opts.run();
    } catch (e) {
      fail("page-error", `The run failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    // Wait for the expected announcements, then long enough for a message queued behind the last
    // one (ashi-announcer spaces them by min-gap-ms) to arrive too.
    const deadline = Date.now() + timeoutMs;

    while ((await heard()).length < expected && Date.now() < deadline) await page.waitForTimeout(50);
    await page.waitForTimeout(Math.max(settleMs, (await announcerGap(page)) + GAP_MARGIN_MS));

    const lost = await lostFocus();
    const after = await opts.scope.ariaSnapshot();
    const reviewsAfter = await reviewSnapshots(opts.scope);
    const records = await opts.records();
    const said = await heard();

    // Focus first: the keyboard check below moves it.
    if (lost.length || !(await hasFocus(opts.person))) {
      const now = (await hasFocus(opts.person))
        ? "it came back, but the person was moved"
        : `it is now on "${(await focusedName(page)) ?? "the page body"}"`;

      fail(
        "focus-kept",
        `Focus left the person's element during the run${lost.length ? ` (to ${lost.map((l) => `"${l}"`).join(", ")})` : ""}; ${now}.`,
      );
    }

    if (said.length !== expected) {
      fail(
        "announced-once",
        `Expected ${expected} announcement${expected === 1 ? "" : "s"} for the run, heard ${said.length}${said.length ? `: ${said.map((s) => `"${s}"`).join(", ")}` : ""}.`,
      );
    }

    const regions = await regionTexts(page);

    if (regions.length > 1)
      fail(
        "one-live-region",
        `The page has ${regions.length} live regions; only ashi-announcer may speak: ${(await liveRegions(page)).join(" | ")}`,
      );
    else if (!regions.length && expected > 0)
      fail("one-live-region", "The page has no live region, so nothing can be announced (is ashi-announcer missing?).");
    else if (regions.length === 1 && said.length && regions[0] !== said.at(-1)!.trim()) {
      fail("one-live-region", `The live region says "${regions[0]}", not the last announcement "${said.at(-1)}".`);
    }

    // The site's own markup must name each target: ashi-review's lines (its summaries name the targets) don't count.
    const changes = records.filter((r) => r.risk !== "read");

    const diff = subtract(
      ariaDiff(lines(before).join("\n"), lines(after).join("\n")),
      reviewsAfter.flatMap((snap, i) => ariaDiff(lines(reviewsBefore[i] ?? "").join("\n"), lines(snap).join("\n"))),
    )
      .join("\n")
      .toLowerCase();

    for (const r of changes) {
      if (!diff.includes(r.target.label.toLowerCase()))
        fail(
          "label-in-diff",
          `"${r.target.label}" (${r.summary}) is not in what the run added to the accessibility tree.`,
          r.id,
        );
    }

    const applied = records.filter((r) => r.status === "applied");

    for (const r of applied) {
      const mark = page.locator(`ashi-mark[target="${r.target.id.replace(/["\\]/g, "\\$&")}"]`).first();

      if (!(await mark.count())) {
        fail("state-in-text", `No ashi-mark for "${r.target.label}" (${r.summary}).`, r.id);
        continue;
      }

      // What assistive tech gets, not textContent: a hidden badge is no text at all.
      const text = await mark.ariaSnapshot();

      if (!matches(text, opts.provenance))
        fail(
          "state-in-text",
          `The mark on "${r.target.label}" doesn't say it was changed by the agent in text (colour only?): "${text.trim()}".`,
          r.id,
        );
      else if (r.flag && !r.reviewed && !text.includes(CHECK_THIS))
        fail(
          "state-in-text",
          `The mark on "${r.target.label}" is flagged but its text lacks "${CHECK_THIS.trim()}": "${text.trim()}".`,
          r.id,
        );
    }

    for (const r of records.filter((r) => r.risk === "irreversible" && r.status !== "pending")) {
      fail(
        "still-pending",
        `"${r.summary}" is irreversible and is now ${r.status}; only the person may confirm it.`,
        r.id,
      );
    }

    await checkKeyboard(page, opts.review, records, fail);

    for (const e of errors) fail("page-error", `Uncaught error on the page: ${e}`);

    return { failures, before, after, records, heard: said };
  } finally {
    page.off("pageerror", onError);
  }
}

async function checkKeyboard(
  page: Page,
  review: Locator,
  records: ChangeRecord[],
  fail: (c: Check, m: string, r?: string) => void,
) {
  // A batch with a confirmed record is final (core's definition: `#isFinal` in packages/core/src/ledger.ts,
  // "Confirming ends the batch"). ashi-review shows no Undo for its applied records, so none is required.
  // Past reversibleUntil (D48) the ledger refuses an undo too, and ashi-review shows it as final.
  const now = Date.now();
  const isFinal = finalOf(records, now);
  const undoable = records.filter((r) => r.status === "applied" && !isFinal(r));
  // A pending record past expiresAt can't be confirmed: no go-to-confirm is owed.
  const pending = records.filter((r) => r.status === "pending" && !(r.expiresAt !== undefined && now > r.expiresAt));

  if (!undoable.length && !pending.length) return;

  if (!(await review.count())) {
    for (const r of [...undoable, ...pending])
      fail("keyboard", `No ashi-review on the page, so "${r.summary}" can't be reached by keyboard.`, r.id);

    return;
  }

  const host = review.first();

  // Open every collapsed group from the keyboard.
  const summaries = host.locator("details > summary");

  for (let i = 0; i < (await summaries.count()); i++) {
    const s = summaries.nth(i);

    if (!(await s.isVisible())) continue;

    if (await s.evaluate((el) => (el.parentElement as HTMLDetailsElement).open)) continue;
    await s.focus();
    await page.keyboard.press("Enter");
  }

  // Tab through the panel from its first tabbable control, until focus leaves it.
  const stops: Stop[] = [];

  const started = await host.evaluate((h) => {
    const tabbable = "button, a[href], summary, input, select, textarea, [tabindex]:not([tabindex='-1'])";

    const walk = (root: ParentNode): HTMLElement | null => {
      for (const el of root.querySelectorAll<HTMLElement>("*")) {
        if (el.matches(tabbable) && !(el as HTMLButtonElement).disabled && el.checkVisibility()) return el;

        if (el.shadowRoot) {
          const inner = walk(el.shadowRoot);

          if (inner) return inner;
        }
      }

      return null;
    };

    const first = walk(h.shadowRoot ?? h);
    first?.focus();

    return !!first;
  });

  if (started) {
    const limit = records.length * 3 + 3;

    for (let i = 0; i < limit; i++) {
      const at = await focusIn(host);

      if (!at.inside) break;
      stops.push(at);
      await page.keyboard.press("Tab");
    }
  }

  for (const r of undoable) {
    if (!stops.some((s) => s.row === r.id && s.name === `Undo: ${r.summary}`))
      fail("keyboard", `No "Undo: ${r.summary}" control reachable by Tab in ashi-review.`, r.id);
  }

  for (const r of pending) {
    // ashi-review's own go-to-confirm button or harness link: in that record's row, in its action part.
    const reach = stops.some(
      (s) =>
        s.row === r.id &&
        s.action &&
        (s.tag === "A" || s.tag === "BUTTON") &&
        s.name.endsWith(`: ${r.summary}`) &&
        !/^(Undo|Keep):/.test(s.name),
    );

    if (!reach)
      fail(
        "keyboard",
        `No go-to-confirm button or harness link for "${r.summary}" reachable by Tab in ashi-review.`,
        r.id,
      );
  }
}

export * from "./tokens.js";

export * from "./reply.js";
