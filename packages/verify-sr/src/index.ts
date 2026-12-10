/**
 * @ashiato/verify-sr: checks what a real screen reader said during a scripted agent run against the
 * ledger's records. Pure TypeScript, no page and no screen reader: `transcriptCheck` takes a list of
 * spoken phrases (plus where the run started and ended in it) and `export()` records, and returns
 * failures in `@ashiato/verify`'s `{ check, record?, message }` shape instead of throwing.
 *
 * The Guidepup half that produces the phrases is `runUnderScreenReader` in `@ashiato/verify-sr/run`
 * (CI only). What changed always comes from the records, never from what was spoken.
 */
import type { ChangeRecord } from "@ashiato/core";

export type SrCheck = "sr-summary-once" | "sr-silent-during-run" | "sr-undo-spoken";

export interface SrFailure {
  check: SrCheck;
  /** The record id, for checks about one record. */
  record?: string;
  message: string;
}

export interface TranscriptOptions {
  /** Log length when the run started (`batchstart`): phrases before it are the page loading and the story's set-up. */
  start: number;
  /** Log length when the run ended (`batchend`). Phrases from here on are after the run. */
  end: number;
  /**
   * Log length when the walk through `ashi-review` began. Default: the log's length. The summary counts only
   * before it (from `end`), Undo names only from it: walk speech is navigation, not an announcement.
   */
  walk?: number;
  /** `[from, to)` log ranges a story keypress caused. Speech in them is not chatter. */
  keys?: [number, number][];
  /** The run's summary as the site worded it (the announcer's `ashi-announce` text). Missing means nothing was announced. */
  summary?: string;
  /**
   * What the summary should say for these records, in the site's own wording. When given, an
   * announcement that disagrees (a wrong count, say) fails `sr-summary-once` even if spoken once.
   */
  summaryFor?(records: ChangeRecord[]): string;
}

/**
 * Words NVDA appends for roles and states, as trailing ", word" parts ("Undo: Added bread, button").
 * Dropped only there, never inside the text, so a summary like "Added link cable" keeps its words.
 * Colour words are never dropped: colour alone must not stand in for state.
 */
const ROLE_WORDS = new Set([
  "button",
  "link",
  "visited",
  "clickable",
  "collapsed",
  "expanded",
  "heading",
  "landmark",
  "region",
  "graphic",
]);

/** A phrase's ", " parts without the trailing role and state parts. */
function parts(text: string): string[] {
  const out = text.split(",");

  while (out.length > 1 && ROLE_WORDS.has(out.at(-1)!.trim().toLowerCase())) out.pop();

  return out;
}

/** Trailing role and state parts dropped, then lower case, punctuation and symbols to single spaces. */
export function normalise(text: string): string {
  return parts(text)
    .join(",")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Whether a phrase speaks exactly `want` (normalised): its last parts, after dropping trailing role
 * words, must normalise to it. Earlier parts may be NVDA's context ("Other changes, grouping, …"); a
 * longer text that starts the same way ("Undo: Added milk chocolate" for "Undo: Added milk") never matches.
 */
function speaksExactly(phrase: string, want: string): boolean {
  const ps = parts(phrase);

  for (let i = 0; i < ps.length; i++) if (normalise(ps.slice(i).join(",")) === want) return true;

  return false;
}

/** Non-overlapping occurrences of `needle` in `hay`, on word boundaries (both normalised). */
function occurrences(hay: string, needle: string): number {
  if (!needle) return 0;
  const h = ` ${hay} `;
  const n = ` ${needle} `;
  let count = 0;

  for (let i = h.indexOf(n); i !== -1; i = h.indexOf(n, i + n.length - 1)) count++;

  return count;
}

const quote = (ps: string[]) => ps.map((p) => `"${p}"`).join(", ");

/**
 * Checks a screen reader's phrase log against the run's records:
 *
 * - `sr-summary-once`: the site's summary is spoken exactly once after the run ended and before the
 *   walk (`end` to `walk`). It may be split over phrases. No summary to look for (the page announced
 *   nothing) fails too, and so does a summary that disagrees with `summaryFor(records)` when given.
 * - `sr-silent-during-run`: no phrase between `start` and `end` that no story keypress (`keys`) caused.
 * - `sr-undo-spoken`: walking `ashi-review` (`walk` onward), each applied record of a batch that isn't
 *   final speaks exactly "Undo: <summary>" as the last ", " parts of a phrase (trailing role words aside),
 *   and each phrase counts for one record only. A row read without "Undo", a bare "Undo", or a longer
 *   summary that starts the same way is not it.
 *
 * Throws on segment indexes that don't fit the log, so a broken harness never passes quietly.
 */
export function transcriptCheck(phrases: string[], records: ChangeRecord[], opts: TranscriptOptions): SrFailure[] {
  const { start, end } = opts;
  const walk = opts.walk ?? phrases.length;

  if (!(Number.isInteger(start) && start >= 0 && start <= end))
    throw new RangeError(`transcriptCheck: start (${start}) must be an index from 0 to end (${end}).`);

  if (!(Number.isInteger(end) && end <= phrases.length))
    throw new RangeError(`transcriptCheck: end (${end}) is past the log's ${phrases.length} phrases.`);

  if (!(Number.isInteger(walk) && walk >= end && walk <= phrases.length))
    throw new RangeError(
      `transcriptCheck: walk (${walk}) must be between end (${end}) and the log's length (${phrases.length}).`,
    );

  const failures: SrFailure[] = [];

  // Summary once, after the run and before the walk. Joined, so a summary NVDA split over two phrases still counts.
  if (opts.summary === undefined || !normalise(opts.summary)) {
    failures.push({
      check: "sr-summary-once",
      message:
        "The page announced nothing at the end of the run, so there was no summary to hear (is ashi-announcer missing?).",
    });
  } else {
    const heard = occurrences(phrases.slice(end, walk).map(normalise).join(" "), normalise(opts.summary));
    const want = opts.summaryFor?.(records);

    if (want !== undefined && normalise(want) !== normalise(opts.summary)) {
      failures.push({
        check: "sr-summary-once",
        message: `The page announced "${opts.summary}", but the records say "${want}".`,
      });
    } else if (heard !== 1) {
      failures.push({
        check: "sr-summary-once",
        message: `Expected the screen reader to speak the summary "${opts.summary}" once after the run (before the walk); heard it ${heard} times.`,
      });
    }
  }

  // Silent during the run, except what the story's own keypresses caused.
  const keys = opts.keys ?? [];

  const chatter = phrases
    .slice(start, end)
    .filter((p, i) => normalise(p) && !keys.some(([from, to]) => start + i >= from && start + i < to));

  if (chatter.length) {
    failures.push({
      check: "sr-silent-during-run",
      message: `The screen reader spoke during the run (only the summary at its end should be heard): ${quote(chatter)}.`,
    });
  }

  // Each undoable record's "Undo: <summary>", exactly, in its own phrase of the walk (one phrase per record).
  const final = new Set(records.filter((r) => r.status === "confirmed").map((r) => r.batch));
  const walked = phrases.slice(walk);
  const used = new Set<number>();

  for (const r of records.filter((r) => r.status === "applied" && !final.has(r.batch))) {
    const want = normalise(`Undo: ${r.summary}`);
    const at = walked.findIndex((p, i) => !used.has(i) && speaksExactly(p, want));

    if (at === -1)
      failures.push({
        check: "sr-undo-spoken",
        record: r.id,
        message: `Walking ashi-review never spoke "Undo: ${r.summary}".`,
      });
    else used.add(at);
  }

  return failures;
}

/** A phrase as the screen reader spoke it, with the test's clock time. */
export interface TimedPhrase {
  at: number;
  text: string;
}

/** A moment in the run, on the same clock: a ledger event, the start of the walk, or a story keypress (`at` to `end`). */
export type Mark = { at: number; kind: "batchstart" | "batchend" | "walk" } | { at: number; kind: "key"; end: number };

/** What `runUnderScreenReader` collects. Committed as JSON for recorded fixtures. */
export interface PhraseLog {
  phrases: TimedPhrase[];
  marks: Mark[];
  /** `ashi-announce` texts from the end of the run on. The first is the run's summary. */
  announced: string[];
}

/** The log's length at time `t`: phrases spoken before it. */
const lengthAt = (phrases: TimedPhrase[], t: number) => phrases.filter((p) => p.at < t).length;

/**
 * Turns a timestamped log into `transcriptCheck`'s input (D43): each mark becomes the log's length
 * at that moment. Uses the first `batchstart` and the first `batchend` after it.
 */
export function segment(log: PhraseLog): TranscriptOptions & { phrases: string[] } {
  const phrases = [...log.phrases].sort((a, b) => a.at - b.at);
  const first = (kind: Mark["kind"], after = -Infinity) => log.marks.find((m) => m.kind === kind && m.at >= after);
  const started = first("batchstart");

  if (!started) throw new Error("segment: no batchstart in the log; the run never started.");
  const ended = first("batchend", started.at);

  if (!ended) throw new Error("segment: no batchend after the batchstart; the run never ended.");
  const walked = first("walk", ended.at);

  const out: TranscriptOptions & { phrases: string[] } = {
    phrases: phrases.map((p) => p.text),
    start: lengthAt(phrases, started.at),
    end: lengthAt(phrases, ended.at),
    // A key's window lasts its settle time (seconds). A key that starts the run is cut at batchstart, and
    // like Guidepup's "initial" capture a key excuses at most the first phrase after it, so chatter from
    // the run's first steps is never put down to the key.
    keys: log.marks.flatMap((m) => {
      if (m.kind !== "key") return [];
      const until = started.at >= m.at && started.at < m.end ? started.at : m.end;
      const from = lengthAt(phrases, m.at);

      return [[from, Math.min(lengthAt(phrases, until), from + 1)] as [number, number]];
    }),
  };

  if (walked) out.walk = lengthAt(phrases, walked.at);

  if (log.announced[0] !== undefined) out.summary = log.announced[0];

  return out;
}
