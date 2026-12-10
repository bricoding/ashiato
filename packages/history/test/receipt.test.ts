import { describe, expect, it } from "vitest";
import type { Actor, ChangeRecord, Status } from "@ashiato/core";
import { receipt, receiptCheck, stateWords } from "../src/index.js";

const agent: Actor = { kind: "agent", name: "Shopping agent", via: "mcp" };
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 26, 12);
const HREF = "https://shop.example/account/history/b1";

let n = 0;

function rec(summary: string, status: Status, over: Partial<ChangeRecord> = {}): ChangeRecord {
  const risk =
    status === "done" ? "read" : ["applied", "reverting", "reverted"].includes(status) ? "reversible" : "irreversible";

  return {
    id: `r${++n}`,
    batch: "b1",
    seq: n,
    actor: agent,
    intent: "Reorder my usual groceries",
    action: "a",
    target: { id: `t${n}`, label: summary },
    after: null,
    risk,
    summary,
    status,
    reviewed: false,
    at: NOW - DAY,
    ...over,
  } as ChangeRecord;
}

const records = [
  rec("Eggs: 1 → 2 dozen", "applied", { reversibleUntil: Date.UTC(2026, 11, 3, 12) }),
  rec("Swapped oat milk for almond milk", "reverted"),
  rec("Added sourdough loaf", "applied"),
  rec("Read your order history", "done"),
  rec("Place the order (£42.10)", "pending", { expiresAt: NOW + DAY }),
  rec("Book delivery slot", "declined"),
  rec("Pay the deposit", "failed", { error: "card declined" }),
  rec("Old order", "pending", { expiresAt: NOW - 1 }),
  rec("Last week's order", "expired"),
  rec("Coupon applied", "applied", { reversibleUntil: NOW - 1 }),
];

describe("stateWords", () => {
  it("puts every state in words, and never says done for anything not done", () => {
    const w = (r: ChangeRecord) => stateWords(r, { now: NOW });
    expect(w(records[0]!)).toBe("Done. Can be undone until 3 December");
    expect(w(records[1]!)).toBe("Undone");
    expect(w(records[2]!)).toBe("Done. Can be undone");
    expect(w(records[4]!)).toBe("Waiting for you, not done. Expires 27 November");
    expect(w(records[5]!)).toBe("Declined, not done");
    expect(w(records[6]!)).toBe("Failed, not done");
    expect(w(records[7]!)).toBe("Expired, not done");
    expect(w(records[8]!)).toBe("Expired, not done");
    expect(w(records[9]!)).toBe("Done. Can no longer be undone");

    for (const r of records.slice(4, 9)) expect(w(r)).toMatch(/not done/);
  });

  it("says final for applied records in a batch with a confirmed one", () => {
    const batch = [rec("Eggs", "applied"), rec("Order", "confirmed")];
    const out = receipt(batch, { href: HREF, now: NOW });
    expect(out.text).toContain("Eggs: Done. Can no longer be undone");
    expect(out.text).toContain("Order: Done. Confirmed");
  });
});

describe("receipt", () => {
  const out = receipt(records, { href: HREF, now: NOW });

  it("plain text names every non-read record with its state in words, and skips reads", () => {
    for (const r of records.filter((r) => r.risk !== "read")) {
      expect(out.text).toContain(`${r.summary}: ${stateWords(r, { now: NOW })}`);
    }

    expect(out.text).not.toContain("Read your order history");
    expect(out.text).toContain("Reorder my usual groceries");
  });

  it("passes the receipt check", () => {
    expect(receiptCheck(out, records, { now: NOW })).toEqual([]);
  });

  it("the receipt check catches a missing record or a missing state", () => {
    const missing = { ...out, text: out.text.replace("Added sourdough loaf", "Added bread") };
    expect(receiptCheck(missing, records, { now: NOW }).map((f) => f.check)).toEqual(["receipt-record"]);
    const wrong = { ...out, text: out.text.replace("Undone", "Done") };
    expect(receiptCheck(wrong, records, { now: NOW }).map((f) => f.check)).toContain("receipt-state");
    const two = { ...out, html: `${out.html}<a href="https://shop.example/undo/r1">Undo</a>` };
    expect(receiptCheck(two, records, { now: NOW }).map((f) => f.check)).toEqual(["receipt-one-link"]);
  });

  it("has exactly one link, to the site's history page, whose text says where it goes; no undo or confirm link", () => {
    expect(out.html.match(/<a\b/g)).toHaveLength(1);
    expect(out.html).toContain(`href="${HREF}"`);
    expect(out.html).toMatch(/<a href="[^"]+">See and undo these changes on your account<\/a>/);
    expect(out.text).toContain(`See and undo these changes on your account: ${HREF}`);
    expect(out.text.match(/https?:\/\//g)).toHaveLength(1);
    expect(out.html).not.toMatch(/undo\/|confirm\//i);
  });

  it("HTML is semantic: a heading, one list item per record, state in text, no colour, no images", () => {
    expect(out.html).toMatch(/<h1>What your agent did<\/h1>/);
    expect(out.html).toContain("<ul>");
    expect(out.html.match(/<li>/g)).toHaveLength(records.filter((r) => r.risk !== "read").length);

    for (const r of records.filter((r) => r.risk !== "read")) expect(out.html).toContain(stateWords(r, { now: NOW }));
    expect(out.html).not.toMatch(/style=|color|<img|<font/i);
  });

  it("escapes HTML in site and agent text", () => {
    const evil = receipt([rec("<script>alert(1)</script>", "applied", { intent: "<b>hi</b>" })], {
      href: HREF,
      now: NOW,
    });

    expect(evil.html).not.toContain("<script>");
    expect(evil.html).toContain("&lt;script&gt;");
    expect(evil.html).not.toContain("<b>hi</b>");
  });

  it("agent-written text can't add a link to the HTML: markup is escaped, and the receipt check flags a URL in the text", () => {
    const sneaky = [
      rec('Added eggs <a href="https://evil.example/undo">Undo now</a>', "applied", {
        intent: "See https://evil.example",
      }),
    ];

    const out = receipt(sneaky, { href: HREF, now: NOW });
    expect(out.html.match(/<a\b/g)).toHaveLength(1);
    expect(out.html).toContain("&lt;a href=&quot;https://evil.example/undo&quot;&gt;");
    // A plain-text mail client may still autolink a URL in agent text: the check says so.
    expect(receiptCheck(out, sneaky, { now: NOW }).map((f) => f.check)).toEqual(["receipt-one-link"]);
  });

  it("takes the site's own words", () => {
    const own = receipt(records, {
      href: HREF,
      now: NOW,
      heading: "Your shopping agent's changes",
      linkText: "Open your order history",
      state: (r, d) => (r.status === "reverted" ? "Taken back" : d),
    });

    expect(own.text).toContain("Your shopping agent's changes");
    expect(own.text).toContain("Swapped oat milk for almond milk: Taken back");
    expect(own.html).toContain(">Open your order history</a>");
  });

  it("refuses a link that isn't http(s)", () => {
    expect(() => receipt(records, { href: "javascript:alert(1)" })).toThrow();
  });

  it("with nothing to report, says so", () => {
    const empty = receipt([rec("Read", "done")], { href: HREF, now: NOW });
    expect(empty.text).toContain("Your agent didn't change anything.");
  });
});
