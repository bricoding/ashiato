import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { ChangeRecord } from "@ashiato/core";
import { normalise, segment, transcriptCheck } from "../src/index.js";
import type { PhraseLog } from "../src/index.js";

// Hand-written phrase logs, shaped like NVDA's speech (comma-joined parts, role words, punctuation).

const SUMMARY = "Shopping agent made 2 changes to your cart. Checkout is waiting for you.";

const rec = (over: Partial<ChangeRecord>): ChangeRecord => ({
  id: "r1",
  batch: "b1",
  seq: 1,
  actor: { kind: "agent", name: "Shopping agent", via: "test" },
  intent: "Reorder",
  action: "cart.add",
  target: { id: "line-bread", label: "Sourdough loaf" },
  before: { qty: 0 },
  after: { qty: 1 },
  risk: "reversible",
  summary: "Added Sourdough loaf",
  status: "applied",
  reviewed: false,
  at: 0,
  ...over,
});

const RECORDS: ChangeRecord[] = [
  rec({
    id: "read",
    seq: 0,
    risk: "read",
    status: "done",
    summary: "Read past orders",
    target: { id: "history", label: "Past orders" },
  }),
  rec({ id: "bread" }),
  rec({
    id: "milk",
    seq: 2,
    summary: "Swapped oat milk for almond milk",
    target: { id: "line-milk", label: "Almond milk" },
    flag: { reason: "Out of stock" },
  }),
  rec({
    id: "order",
    seq: 3,
    risk: "irreversible",
    status: "pending",
    summary: "Place the order",
    target: { id: "order", label: "Checkout" },
  }),
];

/** Before the run: page title and the story's own focus. During: nothing. After: the summary, then the walk. */
const GOOD = {
  phrases: [
    "Fresh Market, Google Chrome For Testing",
    "Replay the agent, button",
    // batchstart (2)
    // batchend (2)
    SUMMARY,
    // walk (3)
    "Other changes, button, collapsed",
    "expanded",
    "Keep: Swapped oat milk for almond milk, button",
    "Undo: Swapped oat milk for almond milk, button",
    "Undo: Added Sourdough loaf, button",
    "Review order: Place the order, button",
    "Undo all 2 changes, button",
  ],
  start: 2,
  end: 2,
  walk: 3,
};

const checks = (f: { check: string }[]) => f.map((x) => x.check);

describe("transcriptCheck", () => {
  test("a good run: summary once after the run, silence during it, every Undo spoken", () => {
    expect(transcriptCheck(GOOD.phrases, RECORDS, { ...GOOD, summary: SUMMARY })).toEqual([]);
  });

  test("the summary missing", () => {
    const phrases = GOOD.phrases.filter((p) => p !== SUMMARY);
    const f = transcriptCheck(phrases, RECORDS, { start: 2, end: 2, walk: 2, summary: SUMMARY });
    expect(checks(f)).toEqual(["sr-summary-once"]);
    expect(f[0]!.message).toMatch(/heard it 0 times/);
  });

  test("no summary to look for (the page announced nothing) fails summary-once", () => {
    const f = transcriptCheck(GOOD.phrases, RECORDS, { ...GOOD });
    expect(checks(f)).toEqual(["sr-summary-once"]);
    expect(f[0]!.message).toMatch(/announced nothing/);
  });

  test("the summary spoken twice", () => {
    const phrases = [...GOOD.phrases.slice(0, 3), SUMMARY, ...GOOD.phrases.slice(3)];
    const f = transcriptCheck(phrases, RECORDS, { start: 2, end: 2, walk: 4, summary: SUMMARY });
    expect(checks(f)).toEqual(["sr-summary-once"]);
    expect(f[0]!.message).toMatch(/heard it 2 times/);
  });

  test("the summary split over two phrases still counts once", () => {
    const phrases = [
      ...GOOD.phrases.slice(0, 2),
      "Shopping agent made 2 changes to your cart.",
      "Checkout is waiting for you.",
      ...GOOD.phrases.slice(3),
    ];

    expect(transcriptCheck(phrases, RECORDS, { start: 2, end: 2, walk: 4, summary: SUMMARY })).toEqual([]);
  });

  test("the summary text read again during the walk (focus on text that repeats it) is navigation, not a second announcement", () => {
    const phrases = [...GOOD.phrases, `Your cart, ${SUMMARY}`];
    expect(transcriptCheck(phrases, RECORDS, { ...GOOD, summary: SUMMARY })).toEqual([]);
    // ...and a summary heard only during the walk is not the announcement either.
    const late = [...GOOD.phrases.filter((p) => p !== SUMMARY), SUMMARY];
    expect(checks(transcriptCheck(late, RECORDS, { start: 2, end: 2, walk: 2, summary: SUMMARY }))).toEqual([
      "sr-summary-once",
    ]);
  });

  test("a summary spoken before the run ended does not count as the one after it", () => {
    const phrases = [...GOOD.phrases.slice(0, 2), SUMMARY, ...GOOD.phrases.slice(3)];
    const f = transcriptCheck(phrases, RECORDS, { start: 2, end: 3, walk: 3, summary: SUMMARY });
    expect(checks(f).sort()).toEqual(["sr-silent-during-run", "sr-summary-once"]);
  });

  test("a phrase spoken during the run", () => {
    const phrases = [...GOOD.phrases.slice(0, 2), "Added Sourdough loaf", ...GOOD.phrases.slice(2)];
    const f = transcriptCheck(phrases, RECORDS, { start: 2, end: 3, walk: 4, summary: SUMMARY });
    expect(f).toEqual([{ check: "sr-silent-during-run", message: expect.stringContaining('"Added Sourdough loaf"') }]);
  });

  test("speech a story keypress caused during the run is not chatter", () => {
    const phrases = [...GOOD.phrases.slice(0, 2), "pressed", ...GOOD.phrases.slice(2)];
    expect(transcriptCheck(phrases, RECORDS, { start: 2, end: 3, walk: 4, keys: [[2, 3]], summary: SUMMARY })).toEqual(
      [],
    );
    // ...but only that keypress's own window.
    const more = [...GOOD.phrases.slice(0, 2), "pressed", "Added Sourdough loaf", ...GOOD.phrases.slice(2)];
    expect(
      checks(transcriptCheck(more, RECORDS, { start: 2, end: 4, walk: 5, keys: [[2, 3]], summary: SUMMARY })),
    ).toEqual(["sr-silent-during-run"]);
  });

  test("an applied record's Undo never spoken", () => {
    const phrases = GOOD.phrases.filter((p) => !p.startsWith("Undo: Added"));
    const f = transcriptCheck(phrases, RECORDS, { ...GOOD, summary: SUMMARY });
    expect(f).toEqual([
      { check: "sr-undo-spoken", record: "bread", message: expect.stringContaining("Undo: Added Sourdough loaf") },
    ]);
  });

  test("an Undo spoken only before the walk (e.g. during the run) does not count", () => {
    const phrases = GOOD.phrases.filter((p) => !p.startsWith("Undo: Added"));
    phrases.splice(2, 0, "Undo: Added Sourdough loaf, button");
    const f = transcriptCheck(phrases, RECORDS, { start: 2, end: 3, walk: 4, summary: SUMMARY });
    expect(checks(f).sort()).toEqual(["sr-silent-during-run", "sr-undo-spoken"]);
  });

  test('an Undo with no accessible name of its own (just "Undo") is not the record\'s Undo', () => {
    const phrases = GOOD.phrases.map((p) => (p.startsWith("Undo:") ? "Undo, button" : p));
    const f = transcriptCheck(phrases, RECORDS, { ...GOOD, summary: SUMMARY });
    expect(checks(f)).toEqual(["sr-undo-spoken", "sr-undo-spoken"]);
  });

  test("state must be text: a row or summary that matches only by colour words does not count", () => {
    // The Undo row read as its summary plus a colour, with no "Undo".
    const colourRow = GOOD.phrases.map((p) =>
      p === "Undo: Added Sourdough loaf, button" ? "Added Sourdough loaf, blue, button" : p,
    );

    expect(transcriptCheck(colourRow, RECORDS, { ...GOOD, summary: SUMMARY })).toEqual([
      { check: "sr-undo-spoken", record: "bread", message: expect.any(String) },
    ]);
    // An announcement that names the changes only by their highlight colour.
    const colourSummary = GOOD.phrases.map((p) => (p === SUMMARY ? "2 items in your cart are highlighted blue." : p));
    expect(checks(transcriptCheck(colourSummary, RECORDS, { ...GOOD, summary: SUMMARY }))).toEqual(["sr-summary-once"]);
  });

  test("no Undo is required for a final batch (a confirmed record ends it) or for reverted, pending and read records", () => {
    const final = RECORDS.map((r) => (r.id === "order" ? { ...r, status: "confirmed" as const } : r));
    const phrases = GOOD.phrases.filter((p) => !p.startsWith("Undo:"));
    expect(transcriptCheck(phrases, final, { ...GOOD, summary: SUMMARY })).toEqual([]);
    const reverted = RECORDS.map((r) => (r.status === "applied" ? { ...r, status: "reverted" as const } : r));
    expect(transcriptCheck(phrases, reverted, { ...GOOD, summary: SUMMARY })).toEqual([]);
  });

  test("an Undo matches its own summary exactly, not a longer one that starts the same way", () => {
    const milk = rec({ id: "milk", summary: "Added milk" });
    const choc = rec({ id: "choc", seq: 2, summary: "Added milk chocolate" });

    const f = transcriptCheck([SUMMARY, "Undo: Added milk chocolate, button"], [milk, choc], {
      start: 0,
      end: 0,
      walk: 1,
      summary: SUMMARY,
    });

    expect(f).toEqual([
      { check: "sr-undo-spoken", record: "milk", message: expect.stringContaining("Undo: Added milk") },
    ]);
    // Both spoken: both satisfied, whichever comes first.
    const both = [SUMMARY, "Undo: Added milk chocolate, button", "Undo: Added milk, button"];
    expect(transcriptCheck(both, [milk, choc], { start: 0, end: 0, walk: 1, summary: SUMMARY })).toEqual([]);
  });

  test("each spoken Undo satisfies at most one record", () => {
    const a = rec({ id: "a", summary: "Added Bananas" });
    const b = rec({ id: "b", seq: 2, summary: "Added Bananas" });

    const f = transcriptCheck([SUMMARY, "Undo: Added Bananas, button"], [a, b], {
      start: 0,
      end: 0,
      walk: 1,
      summary: SUMMARY,
    });

    expect(f).toEqual([{ check: "sr-undo-spoken", record: "b", message: expect.any(String) }]);
  });

  test("an Undo still matches with a comma in its summary, or with NVDA's context parts before it", () => {
    const coffee = rec({ id: "coffee", summary: "Added Coffee beans, medium" });
    const bread = rec({ id: "bread", seq: 2 });

    const phrases = [
      SUMMARY,
      "Undo: Added Coffee beans, medium, button",
      "Other changes, grouping, Undo: Added Sourdough loaf, button",
    ];

    expect(transcriptCheck(phrases, [coffee, bread], { start: 0, end: 0, walk: 1, summary: SUMMARY })).toEqual([]);
  });

  test('role words inside a summary are kept: "Undo: Added link cable" is not "Added cable"', () => {
    const cable = rec({ id: "cable", summary: "Added cable" });

    const f = transcriptCheck([SUMMARY, "Undo: Added link cable, button"], [cable], {
      start: 0,
      end: 0,
      walk: 1,
      summary: SUMMARY,
    });

    expect(checks(f)).toEqual(["sr-undo-spoken"]);
    const linkCable = rec({ id: "link-cable", summary: "Added link cable" });
    expect(
      transcriptCheck([SUMMARY, "Undo: Added link cable, button"], [linkCable], {
        start: 0,
        end: 0,
        walk: 1,
        summary: SUMMARY,
      }),
    ).toEqual([]);
  });

  test("summaryFor: an announcement whose count disagrees with the records fails, even if spoken once", () => {
    const summaryFor = (rs: ChangeRecord[]) =>
      `Shopping agent made ${rs.filter((r) => r.status === "applied").length} changes to your cart. Checkout is waiting for you.`;

    expect(transcriptCheck(GOOD.phrases, RECORDS, { ...GOOD, summary: SUMMARY, summaryFor })).toEqual([]);
    const wrong = "Shopping agent made 3 changes to your cart. Checkout is waiting for you.";
    const phrases = GOOD.phrases.map((p) => (p === SUMMARY ? wrong : p));
    const f = transcriptCheck(phrases, RECORDS, { ...GOOD, summary: wrong, summaryFor });
    expect(f).toEqual([{ check: "sr-summary-once", message: expect.stringMatching(/records say/) }]);
  });

  test("bad segment indexes throw instead of passing quietly", () => {
    expect(() => transcriptCheck(GOOD.phrases, RECORDS, { start: 3, end: 2, summary: SUMMARY })).toThrow(/start/);
    expect(() => transcriptCheck(GOOD.phrases, RECORDS, { start: 0, end: 99, summary: SUMMARY })).toThrow(/end/);
    expect(() => transcriptCheck(GOOD.phrases, RECORDS, { start: 2, end: 2, walk: 1, summary: SUMMARY })).toThrow(
      /walk/,
    );
  });
});

describe("normalise", () => {
  test("drops punctuation, NVDA's role and state words, case and extra spaces", () => {
    expect(normalise("Undo: Swapped oat milk for almond milk, button")).toBe("undo swapped oat milk for almond milk");
    expect(normalise("Open Fresh Market to confirm: Place the order, link")).toBe(
      "open fresh market to confirm place the order",
    );
    expect(normalise("Other changes,  button, collapsed")).toBe("other changes");
    expect(normalise("Added 2 × oat milk — £3.50")).toBe("added 2 oat milk 3 50");
  });
  test('drops role and state words only as trailing ", word" parts, never inside the text', () => {
    expect(normalise("Undo: Added link cable, button")).toBe("undo added link cable");
    expect(normalise("Expanded view, button")).toBe("expanded view");
    expect(normalise("Added Coffee beans, medium, button")).toBe("added coffee beans medium");
  });
  test("keeps colour words: they never stand in for state", () => {
    expect(normalise("Added Sourdough loaf, blue")).toBe("added sourdough loaf blue");
  });
});

describe("segment", () => {
  test("turns timestamped phrases and page marks into log lengths (D43)", () => {
    const log: PhraseLog = {
      phrases: [
        { at: 10, text: "title" },
        { at: 20, text: "Replay, button" },
        { at: 35, text: "pressed" },
        { at: 60, text: SUMMARY },
        { at: 80, text: "Undo: x, button" },
      ],
      marks: [
        { at: 15, kind: "key", end: 40 },
        { at: 30, kind: "batchstart" },
        { at: 50, kind: "batchend" },
        { at: 70, kind: "walk" },
      ],
      announced: [SUMMARY],
    };

    expect(segment(log)).toEqual({
      phrases: ["title", "Replay, button", "pressed", SUMMARY, "Undo: x, button"],
      // The key started before batchstart: its window is cut there, so "pressed" (after it) is not excused.
      start: 2,
      end: 3,
      walk: 4,
      keys: [[1, 2]],
      summary: SUMMARY,
    });
  });
  test("a key that starts the run excuses nothing after batchstart: chatter right after it is caught", () => {
    const log: PhraseLog = {
      phrases: [
        { at: 10, text: "Replay the agent, button" },
        { at: 30, text: "Added Sourdough loaf" },
        { at: 40, text: "Swapped oat milk for almond milk" },
        { at: 60, text: SUMMARY },
        { at: 80, text: "Undo: Swapped oat milk for almond milk, button" },
        { at: 81, text: "Undo: Added Sourdough loaf, button" },
      ],
      // NVDA's key window lasts seconds; this key starts the run at 20.
      marks: [
        { at: 5, kind: "key", end: 2500 },
        { at: 20, kind: "batchstart" },
        { at: 50, kind: "batchend" },
        { at: 70, kind: "walk" },
      ],
      announced: [SUMMARY],
    };

    const s = segment(log);
    const f = transcriptCheck(s.phrases, RECORDS, s);
    expect(checks(f)).toEqual(["sr-silent-during-run"]);
    expect(f[0]!.message).toContain('"Added Sourdough loaf", "Swapped oat milk for almond milk"');
  });
  test("a key pressed during the run excuses at most the first phrase after it", () => {
    const log: PhraseLog = {
      phrases: [
        { at: 30, text: "pressed" },
        { at: 31, text: "Added Sourdough loaf" },
        { at: 60, text: SUMMARY },
      ],
      marks: [
        { at: 10, kind: "batchstart" },
        { at: 25, kind: "key", end: 2000 },
        { at: 50, kind: "batchend" },
      ],
      announced: [SUMMARY],
    };

    const s = segment(log);
    expect(s.keys).toEqual([[0, 1]]);
    const f = transcriptCheck(s.phrases, [], s);
    expect(f).toEqual([{ check: "sr-silent-during-run", message: expect.stringContaining('"Added Sourdough loaf"') }]);
    expect(f[0]!.message).not.toContain('"pressed"');
  });
  test("a log with no batchend or batchstart throws: the run never happened", () => {
    expect(() => segment({ phrases: [], marks: [{ at: 1, kind: "batchstart" }], announced: [] })).toThrow(/batchend/);
    expect(() => segment({ phrases: [], marks: [], announced: [] })).toThrow(/batchstart/);
  });
  test("the first announcement after the run is the summary; none means undefined", () => {
    expect(
      segment({
        phrases: [],
        marks: [
          { at: 1, kind: "batchstart" },
          { at: 2, kind: "batchend" },
        ],
        announced: [],
      }).summary,
    ).toBeUndefined();
  });
});

describe("recorded logs", () => {
  // Phrase logs committed from real runs (D39). Each file is `{ log: PhraseLog, records, expect: Check[] }`.
  const dir = new URL("../fixtures/logs/", import.meta.url);

  const files = (() => {
    try {
      return JSON.parse(readFileSync(new URL("index.json", dir), "utf8")) as string[];
    } catch {
      return [];
    }
  })();

  test.skipIf(!files.length)("each recorded log gives exactly its expected checks", () => {
    for (const f of files) {
      const {
        log,
        records,
        expect: want,
      } = JSON.parse(readFileSync(new URL(f, dir), "utf8")) as {
        log: PhraseLog;
        records: ChangeRecord[];
        expect: string[];
      };

      const s = segment(log);
      expect(checks(transcriptCheck(s.phrases, records, s)).sort(), f).toEqual([...want].sort());
    }
  });
});
