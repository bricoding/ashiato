/**
 * The screen-reader half of @ashiato/verify-sr (D39, D43): runs a story under a real screen reader
 * through Guidepup, walks `ashi-review` with the reader's own keys, and returns the timestamped phrase
 * log plus `transcriptCheck`'s failures. CI only: starting a screen reader changes system settings,
 * so nothing here runs on a developer's machine by default.
 *
 * Why a speech tap: in Guidepup 0.40 NVDA's `spokenPhraseLog()` only keeps speech captured while a
 * Guidepup command (or `capture()`) is in flight, and joins each command's phrases into one. A live
 * region speaking on its own (the summary, or chatter during a run) is not logged with a time. So
 * `nvdaSpeechTap()` joins the same local NVDA relay channel Guidepup uses as a second listener and
 * timestamps every phrase NVDA speaks. It relies on Guidepup's internal `NVDAClient` (pinned version).
 */
import { createRequire } from "node:module";
import type { Frame, Page } from "@playwright/test";
import type { ChangeRecord } from "@ashiato/core";
import { segment, transcriptCheck } from "./index.js";
import type { Mark, PhraseLog, SrFailure, TimedPhrase } from "./index.js";

/** The reader's controls the walk needs. A Guidepup `nvda` or `voiceOver` instance satisfies it. */
export interface Reader {
  /** Presses a key through the operating system, so the reader hears it as the person's. */
  press(key: string): Promise<void>;
}

/** Every phrase the reader speaks, with the time it was heard. */
export interface SpeechTap {
  phrases(): TimedPhrase[];
  stop(): void | Promise<void>;
}

export interface Driver {
  reader: Reader;
  speech: SpeechTap;
}

export interface StoryContext {
  page: Page;
  /** Presses a key through the reader and marks the speech it causes as the story's own (not chatter). */
  press(key: string): Promise<void>;
}

export interface Story {
  /** Page to open, relative to `baseURL`. */
  path: string;
  /** Waits until the page is ready to run. */
  ready?(page: Page): Promise<void>;
  /** Starts the scripted agent run. It need not wait for the end: runUnderScreenReader waits for `batchend`. */
  run(ctx: StoryContext): Promise<void>;
  /** The ledger's `export()` after the run. */
  records(page: Page): Promise<ChangeRecord[]>;
  /** Selector of the `ashi-review` to walk. Default `ashi-review`. */
  review?: string;
  /** The frame that holds the `ashi-review` (a chat host's sandboxed panel). Default: the page itself. */
  frame?(page: Page): Frame;
  /** What the run's summary should say for its records (the site's wording). Checked by `sr-summary-once`. */
  summaryFor?(records: ChangeRecord[]): string;
}

export interface RunOptions {
  /** How long to wait for `batchend`. Default 60 s. */
  runTimeoutMs?: number;
  /** Quiet time after `batchend` before the walk, for the summary to be spoken. Default 4 s. */
  settleMs?: number;
  /** Quiet time after each key, for its speech to arrive. Default 750 ms. */
  keySettleMs?: number;
}

export interface SrReport {
  log: PhraseLog;
  records: ChangeRecord[];
  failures: SrFailure[];
}

const require = createRequire(import.meta.url);

/** The @guidepup/guidepup version the speech tap was written against (its internal NVDAClient). */
export const GUIDEPUP_VERSION = "0.40.0";

/** Throws unless `installed` is exactly the pinned Guidepup version: the tap reads Guidepup internals. */
export function assertGuidepupVersion(installed: string): void {
  if (installed !== GUIDEPUP_VERSION) {
    throw new Error(
      `nvdaSpeechTap: @guidepup/guidepup ${installed} is installed, but the speech tap is pinned to ${GUIDEPUP_VERSION} ` +
        "(it uses Guidepup's internal NVDAClient). Re-check lib/windows/NVDA/NVDAClient.js, then update GUIDEPUP_VERSION " +
        "and package.json together.",
    );
  }
}

/**
 * Listens to NVDA's speech on the local relay channel Guidepup's NVDA uses. Start it after NVDA is
 * running (the `nvda` fixture of `@guidepup/playwright` has started it).
 */
export async function nvdaSpeechTap(): Promise<SpeechTap> {
  assertGuidepupVersion((require("@guidepup/guidepup/package.json") as { version: string }).version);

  // Internal to Guidepup (no exports map): a second client on the same channel, used only to listen.
  const { NVDAClient } =
    require("@guidepup/guidepup/lib/windows/NVDA/NVDAClient.js") as typeof import("@guidepup/guidepup/lib/windows/NVDA/NVDAClient.js");

  const client = new NVDAClient();
  const phrases: TimedPhrase[] = [];
  client.on("speak", (text: string) => {
    if (text.trim()) phrases.push({ at: Date.now(), text });
  });
  await client.connect({ capture: false });

  return { phrases: () => [...phrases], stop: () => client.disconnect() };
}

/** The page's deepest focused element inside `selector`'s host: whether focus is in it, and whether it's a closed `<summary>`. */
const focusInReview = (page: Pick<Page, "evaluate">, selector: string) =>
  page.evaluate((selector) => {
    const host = document.querySelector(selector);
    let el = document.activeElement;
    let inside = el === host;

    while (el?.shadowRoot?.activeElement) {
      el = el.shadowRoot.activeElement;

      if (el === host) inside = true;
    }

    return {
      inside: inside || (!!el && !!host?.contains(el)),
      closedSummary: el?.tagName === "SUMMARY" && !(el.parentElement as HTMLDetailsElement).open,
    };
  }, selector);

/**
 * Runs `story` under the reader and checks what it said against the ledger's records:
 *
 * 1. Marks `batchstart` and `batchend` (from any ledger on the page, before its own listeners run)
 *    and every `ashi-announce` text, through `exposeFunction`.
 * 2. Runs the story, waits for `batchend`, then `settleMs` for the summary.
 * 3. Walks `ashi-review` from its first control with the reader's Tab key, opening collapsed groups with Enter.
 * 4. Segments the log by those marks (D43) and runs `transcriptCheck`.
 */
export async function runUnderScreenReader(
  page: Page,
  driver: Driver,
  story: Story,
  opts: RunOptions = {},
): Promise<SrReport> {
  const runTimeoutMs = opts.runTimeoutMs ?? 60_000;
  const settleMs = opts.settleMs ?? 4000;
  const keySettleMs = opts.keySettleMs ?? 750;
  const review = story.review ?? "ashi-review";
  const marks: Mark[] = [];
  const announced: string[] = [];
  let ended = false;

  await page.exposeFunction("__ashiSrMark", (kind: "batchstart" | "batchend") => {
    marks.push({ at: Date.now(), kind });

    if (kind === "batchend") ended = true;
  });
  await page.exposeFunction("__ashiSrAnnounce", (text: string) => {
    if (ended) announced.push(text);
  });
  await page.addInitScript(() => {
    type W = Window & { __ashiSrMark?(k: string): void; __ashiSrAnnounce?(t: string): void };

    const w = window as W;
    const dispatch = EventTarget.prototype.dispatchEvent;
    // A ledger is an EventTarget that isn't a node; mark its batch events before any listener (the announcer) runs.
    EventTarget.prototype.dispatchEvent = function (this: EventTarget, e: Event) {
      if ((e.type === "batchstart" || e.type === "batchend") && !(this instanceof Node)) w.__ashiSrMark?.(e.type);

      return dispatch.call(this, e);
    };

    document.addEventListener("ashi-announce", (e) => w.__ashiSrAnnounce?.(String((e as CustomEvent<unknown>).detail)));
  });

  const press = async (key: string) => {
    const at = Date.now();
    await driver.reader.press(key);
    await page.waitForTimeout(keySettleMs);
    marks.push({ at, kind: "key", end: Date.now() });
  };

  await page.goto(story.path);
  await story.ready?.(page);
  await story.run({ page, press });
  const deadline = Date.now() + runTimeoutMs;

  while (!ended && Date.now() < deadline) await page.waitForTimeout(100);

  if (!ended) throw new Error(`runUnderScreenReader: no batchend within ${runTimeoutMs} ms.`);
  await page.waitForTimeout(settleMs);

  // The walk: from ashi-review's first control, with the reader's own Tab.
  marks.push({ at: Date.now(), kind: "walk" });
  const records = await story.records(page);
  const where = story.frame?.(page) ?? page;

  const started = await where.evaluate((selector) => {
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

    const host = document.querySelector(selector);
    const first = host && walk(host.shadowRoot ?? host);
    first?.focus();

    return !!first;
  }, review);

  if (started) {
    await page.waitForTimeout(keySettleMs);
    const limit = records.length * 4 + 6;

    for (let i = 0; i < limit; i++) {
      const at = await focusInReview(where, review);

      if (!at.inside) break;

      if (at.closedSummary) await driver.reader.press("Enter");
      else await driver.reader.press("Tab");
      await page.waitForTimeout(keySettleMs);
    }
  }

  await page.waitForTimeout(keySettleMs);

  const log: PhraseLog = { phrases: driver.speech.phrases(), marks, announced };
  const s = segment(log);
  const check = story.summaryFor ? { ...s, summaryFor: story.summaryFor } : s;

  return { log, records, failures: transcriptCheck(s.phrases, records, check) };
}
