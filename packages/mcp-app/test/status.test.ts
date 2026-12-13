import { Ledger } from "@ashiato/core";
import type { Summary } from "@ashiato/core";
import { describe, expect, it } from "vitest";
import { statusLine } from "../src/status.js";
import type { StatusText } from "../src/status.js";

const zero: Summary = {
  applied: 0,
  reverted: 0,
  flagged: 0,
  reads: 0,
  pending: 0,
  confirmed: 0,
  declined: 0,
  failed: 0,
  expired: 0,
  total: 0,
  final: false,
};

const NOT_DONE = ["pending", "failed", "expired", "reverted", "declined"] as const;
const SHOWN = ["applied", "flagged", ...NOT_DONE, "confirmed"] as const;

const DONE_WORDS =
  /\b(done|ordered|placed|booked|paid|sent|completed?|finished|purchased|bought|submitted|confirmed|processed|succeeded)\b/i;

/** The counts a default status line states, read back from its words. */
function countsIn(line: string): Partial<Record<keyof Summary, number>> {
  const out: Partial<Record<keyof Summary, number>> = {};

  const grab = (key: keyof Summary, re: RegExp) => {
    const m = line.match(re);

    if (m) out[key] = Number(m[1]);
  };

  grab("pending", /(\d+) actions? (?:is|are) waiting for you/);
  grab("failed", /(\d+) actions? failed/);
  grab("expired", /(\d+) actions? expired/);
  grab("applied", /(\d+) changes? applied/);
  grab("flagged", /(\d+) flagged/);
  grab("reverted", /(\d+) changes? undone/);
  grab("declined", /(\d+) actions? declined/);
  grab("confirmed", /(\d+) actions? confirmed by you/);

  return out;
}

/** Every summary with each shown count 0, 1 or 2, final either way. */
function* summaries(): Generator<Summary> {
  for (let n = 0; n < 2 * 3 ** SHOWN.length; n++) {
    const s: Summary = { ...zero, final: n % 2 === 1 };
    let k = Math.floor(n / 2);

    for (const key of SHOWN) {
      s[key] = k % 3;
      k = Math.floor(k / 3);
    }

    yield s;
  }
}

/** The line's sentences, split where a new count starts. */
const parts = (line: string) => line.split(/(?<=\.) (?=\d)/);

describe("statusLine", () => {
  it("is for the person, in plain words", () => {
    expect(statusLine({ ...zero, applied: 3, total: 3 })).toBe("3 changes applied. You can undo any of them.");
    expect(statusLine({ ...zero, applied: 1, total: 1 })).toBe("1 change applied. You can undo it.");
    expect(statusLine({ ...zero, applied: 2, final: true })).toBe("2 changes applied. They are final.");
    expect(statusLine({ ...zero, pending: 1 })).toBe("1 action is waiting for you to confirm. It is not done.");
    expect(statusLine({ ...zero, pending: 2 })).toBe("2 actions are waiting for you to confirm. They are not done.");
    expect(statusLine(zero)).toBe("No changes.");
  });

  it("puts what isn't done first", () => {
    const line = statusLine({ ...zero, applied: 2, pending: 1, failed: 1 });
    expect(line.indexOf("waiting")).toBeLessThan(line.indexOf("applied"));
    expect(line.indexOf("failed")).toBeLessThan(line.indexOf("applied"));
  });

  it("never says done for pending, failed, expired, undone or declined work", () => {
    for (const s of summaries()) {
      const line = statusLine(s);

      for (const key of NOT_DONE) {
        if (!s[key]) continue;
        const part = parts(line).find((p) => countsIn(p)[key] !== undefined);
        expect(part, `${key} in "${line}"`).toBeDefined();
        expect(part!).toMatch(/\bnot\b|\bundone\b/);
      }

      // Only confirmed work may be called done; take its part out, then no done-word may be left.
      const claims = parts(line)
        .filter((p) => countsIn(p).confirmed === undefined)
        .join(" ")
        .replaceAll(/(It is|They are) not done\./g, "")
        .replaceAll(/did not happen/g, "");

      expect(claims, line).not.toMatch(DONE_WORDS);
    }
  });

  it("states exactly the counts of its summary", () => {
    for (const s of summaries()) {
      const want: Partial<Record<keyof Summary, number>> = {};

      for (const key of SHOWN) if (s[key]) want[key] = s[key];
      expect(countsIn(statusLine(s)), JSON.stringify(s)).toEqual(want);
    }
  });

  it("takes the site's words, part by part, and keeps the default for the rest", () => {
    const text: StatusText = {
      pending: (n) => `${n} order${n === 1 ? " is" : "s are"} waiting for you on Fresh Market. Not placed yet.`,
    };

    expect(statusLine({ ...zero, pending: 1, applied: 2, total: 2 }, text)).toBe(
      "1 order is waiting for you on Fresh Market. Not placed yet. 2 changes applied. You can undo any of them.",
    );
    expect(statusLine(zero, { none: () => "Nothing changed." })).toBe("Nothing changed.");
    expect(statusLine({ ...zero, applied: 1, final: true }, { applied: (n, final) => `${n}/${final}` })).toBe("1/true");
  });

  it("skips a site part that returns an empty string", () => {
    expect(statusLine({ ...zero, flagged: 1, applied: 1 }, { flagged: () => "" })).toBe(
      "1 change applied. You can undo it.",
    );
  });
});

describe("statusLine on real ledger states", () => {
  it("comes from the ledger's summary()", async () => {
    const ledger = new Ledger();
    const a0 = { kind: "agent", name: "Agent", via: "api" } as const;
    const target = { id: "t", label: "Eggs" };
    ledger.register("cart.setQty", { risk: "reversible", apply() {}, revert() {} });
    ledger.register("order.place", { risk: "irreversible", apply() {} });
    ledger.startBatch("x", a0);
    await ledger.record({ action: "cart.setQty", target, before: 1, after: 2, summary: "Set" });
    // The newer change on the target: undo goes newest first.
    const a = await ledger.record({ action: "cart.setQty", target, before: 2, after: 3, summary: "Set" });
    await ledger.record({ action: "order.place", target, before: null, after: 1, summary: "Order" });
    expect(statusLine(ledger.summary())).toBe(
      "1 action is waiting for you to confirm. It is not done. 2 changes applied. You can undo any of them.",
    );
    expect(countsIn(statusLine(ledger.summary()))).toEqual({ pending: 1, applied: 2 });
    await ledger.revert(a.id);
    const s = ledger.summary();
    expect(countsIn(statusLine(s))).toEqual({ pending: 1, applied: s.applied, reverted: s.reverted });
  });
});
