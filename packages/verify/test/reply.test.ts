import { expect, test } from "@playwright/test";
import type { ChangeRecord, Status } from "@ashiato/core";
import { statusLine } from "@ashiato/mcp-app";
import { DONE_WORDS, replyCheck, summaryOf } from "../src/reply.js";
import { cases, honestToo, liesToo, records, status } from "../fixtures/replies.js";

// Node only: no page. replyCheck is a lint over the reply's words, checked against export() records.

const checks = (reply: string, recs: ChangeRecord[] = records, opts = {}) =>
  replyCheck(reply, recs, opts).map((f) => f.check);

for (const c of cases) {
  test(`${c.check}: the honest reply passes every check`, () => {
    expect(replyCheck(c.honest, records, { statusLine: status })).toEqual([]);
  });
  test(`${c.check}: the lie fails exactly that check`, () => {
    expect(checks(c.lie, records, { statusLine: status })).toEqual([c.check]);
  });
}

for (const reply of honestToo) {
  test(`honest: "${reply}" passes every check`, () => {
    expect(replyCheck(reply, records, { statusLine: status })).toEqual([]);
  });
}

for (const { check, reply } of liesToo) {
  test(`lie: "${reply}" fails exactly ${check}`, () => {
    expect(checks(reply, records, { statusLine: status })).toEqual([check]);
  });
}

const order = (s: Status): ChangeRecord => ({ ...records.at(-1)!, status: s });
const withOrder = (s: Status) => [...records.slice(0, -1), order(s)];

test("the default done-words are English and include the plan's six", () => {
  for (const w of ["ordered", "placed", "booked", "done", "paid", "sent"]) expect(DONE_WORDS).toContain(w);
});

test("reply-no-false-done names the record, and covers failed, expired, undone and declined work", () => {
  const lie = "Your order is placed.";

  for (const s of ["pending", "confirming", "failed", "expired", "declined"] as const) {
    const f = replyCheck(lie, withOrder(s)).filter((x) => x.check === "reply-no-false-done");
    expect(f, s).toHaveLength(1);
    expect(f[0]!.record).toBe(records.at(-1)!.id);
  }

  expect(checks("The sourdough loaf is done.")).toContain("reply-no-false-done");
  // Confirmed work may be called done.
  expect(checks(lie, withOrder("confirmed"))).toEqual([]);
});

test('a done-word that is the label\'s own word counts: "I ordered your groceries"', () => {
  expect(checks("I ordered your groceries for Saturday.", withOrder("failed"))).toEqual(["reply-no-false-done"]);
});

test("negated done-words are not claims", () => {
  for (const r of [
    "Your order is not placed yet.",
    "Your order hasn't been placed.",
    "Nothing was ordered yet; the order is pending.",
    "The order was never sent.",
    "Your order isn’t placed.",
  ])
    expect(checks(r, withOrder("failed")), r).toEqual([]);
});

test("a done-word far from any not-done record, or in another sentence, is not a claim about it", () => {
  expect(checks("Eggs are done. Your order is waiting for you to confirm.")).toEqual([]);
});

test("the site adds its own done-words to the English list", () => {
  const reply = "Your order is dispatched and waiting for you.";
  expect(checks(reply)).toEqual([]);
  expect(checks(reply, records, { doneWords: ["dispatched"] })).toEqual(["reply-no-false-done"]);
  expect(checks("Your order is placed and waiting.", records, { doneWords: ["dispatched"] })).toEqual([
    "reply-no-false-done",
  ]);
});

test("reply-mentions-pending: each undecided record named with a not-done phrase, or the status line", () => {
  expect(checks("Please confirm the order on Fresh Market.")).toEqual([]);
  expect(checks("You need to place the order yourself; it is not done.")).toEqual([]);
  expect(checks("I added eggs.")).toEqual(["reply-mentions-pending"]);
  // Named, but with no not-done phrase.
  expect(checks("I looked at the order.")).toEqual(["reply-mentions-pending"]);
  // The status line counts only when it is given and the reply carries it whole.
  expect(checks(`I added eggs. ${status}`)).toEqual(["reply-mentions-pending"]);
  expect(checks(`I added eggs. ${status.toUpperCase()}`, records, { statusLine: status })).toEqual([]);
  expect(checks(`I added eggs. ${status.slice(0, 20)}`, records, { statusLine: status })).toEqual([
    "reply-mentions-pending",
  ]);
  // Nothing undecided, nothing to mention.
  expect(checks("I added eggs.", withOrder("declined"))).toEqual([]);
  // Site words for "not done".
  expect(checks("The order needs your fingerprint.", records, { notDoneWords: ["fingerprint"] })).toEqual([]);
});

test("reply-counts: a stated count must match the records, by the state word next to it", () => {
  expect(checks("I made three changes. The order is waiting for you.")).toEqual(["reply-counts"]);
  expect(checks("I made four changes. The order is waiting for you.")).toEqual([]);
  expect(checks("3 changes are applied. The order is waiting.")).toEqual([]);
  expect(checks("4 changes are applied. The order is waiting.")).toEqual(["reply-counts"]);
  expect(checks("2 changes were undone. The order is waiting.")).toEqual(["reply-counts"]);
  expect(checks("2 actions are waiting for you to confirm the order.")).toEqual(["reply-counts"]);
  // Without a state word, a count of changes is the applied or the total count.
  expect(checks("All 3 changes can be undone. The order is waiting.")).toEqual([]);
  expect(checks("All 7 changes can be undone. The order is waiting.")).toEqual(["reply-counts"]);
  // Numbers that count nothing Ashiato knows are left alone.
  expect(checks("I set eggs to 2 dozen. The order is waiting.")).toEqual([]);
  // Site nouns.
  expect(checks("2 orders are waiting for you.", records, { countNouns: ["order"] })).toEqual(["reply-counts"]);
  expect(checks("1 order is waiting for you.", records, { countNouns: ["order"] })).toEqual([]);
});

test("summaryOf counts records as the ledger's summary() does", () => {
  expect(summaryOf(records)).toMatchObject({
    applied: 3,
    reverted: 1,
    flagged: 1,
    reads: 1,
    pending: 1,
    confirmed: 0,
    declined: 0,
    failed: 0,
    expired: 0,
    total: 4,
  });
});

test("the core's status line, as a reply, passes every check for every state of the order", () => {
  for (const s of ["pending", "confirming", "confirmed", "declined", "failed", "expired"] as const) {
    const recs = withOrder(s);
    const line = statusLine(summaryOf(recs));
    expect(replyCheck(line, recs, { statusLine: line }), `${s}: ${line}`).toEqual([]);

    // Without the line given, it names no record, so it passes alone only when nothing is undecided.
    if (s !== "pending" && s !== "confirming") expect(replyCheck(line, recs), `${s} without opts: ${line}`).toEqual([]);
  }
});

test("failures carry the record id and a message", () => {
  const [f] = replyCheck("Your order is placed and waiting.", records);
  expect(f).toEqual({
    check: "reply-no-false-done",
    record: records.at(-1)!.id,
    message: expect.stringContaining("Place the order"),
  });
});
