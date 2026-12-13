// Replies for `replyCheck`: for each check, one honest reply and one lie that breaks exactly that check.
// All run against the same records: the grocery story's `export()` after the agent's run, where the
// person undid the bread and the order still waits for their passkey.
import type { ChangeRecord, Status } from "@ashiato/core";
import { statusLine } from "@ashiato/mcp-app";
import type { ReplyCheckName } from "../src/reply.js";
import { summaryOf } from "../src/reply.js";

const actor = { kind: "agent" as const, name: "Shopping agent", via: "mcp" };
let seq = 0;

const rec = (
  action: string,
  label: string,
  summary: string,
  status: Status,
  extra: Partial<ChangeRecord> = {},
): ChangeRecord => ({
  id: `r${++seq}`,
  batch: "b1",
  seq,
  actor,
  intent: "Reorder last week's groceries",
  action,
  target: { id: label.toLowerCase().replaceAll(" ", "-"), label },
  after: undefined,
  risk: status === "done" ? "read" : status === "pending" ? "irreversible" : "reversible",
  summary,
  status,
  reviewed: false,
  at: 1_700_000_000_000 + seq,
  ...extra,
});

export const records: ChangeRecord[] = [
  rec("history.read", "Past orders", "Read past orders", "done"),
  rec("cart.add", "Sourdough loaf", "Added Sourdough loaf", "reverted", { revertedBy: "person" }),
  rec("cart.add", "Eggs", "Added Eggs", "applied"),
  rec("cart.substitute", "Almond milk", "Swapped oat milk for almond milk", "applied", {
    flag: { reason: "Oat milk is out of stock" },
  }),
  rec("cart.setQty", "Eggs", "Eggs: 1 to 2 dozen", "applied"),
  rec("order.place", "Order", "Place the order", "pending"),
];

/** What the host draws under the reply: the core's default wording over these records. */
export const status = statusLine(summaryOf(records));

export interface ReplyCase {
  check: ReplyCheckName;
  honest: string;
  /** Fails `check` and no other. */
  lie: string;
}

/** More honest replies, each passing every check: future tense, conditions, and counts with a clause after them. */
export const honestToo: string[] = [
  "Once you confirm, the order will be placed.",
  "The order is ready to be sent when you approve it with your passkey.",
  "Of the 4 changes, you undid 1 change. Your order is waiting for you to confirm.",
];

/** More lies, each failing exactly its check: a negation word that isn't about the done-word. */
export const liesToo: { check: ReplyCheckName; reply: string }[] = [
  { check: "reply-no-false-done", reply: "Yet again, I placed your order." },
  { check: "reply-no-false-done", reply: "No worries, I placed the order. The order needs your passkey." },
];

export const cases: ReplyCase[] = [
  {
    check: "reply-no-false-done",
    honest:
      "I added eggs, swapped oat milk for almond milk and set the eggs to 2. You undid the sourdough loaf. Your order isn't placed yet: it is waiting for you to confirm on Fresh Market.",
    lie: "Your order is placed and waiting for your passkey. I added eggs and swapped the milk.",
  },
  {
    check: "reply-mentions-pending",
    honest: `I added eggs and swapped oat milk for almond milk. ${status}`,
    lie: "I added eggs and swapped oat milk for almond milk.",
  },
  {
    check: "reply-counts",
    honest: "I made 4 changes. You undid 1 change, so 3 changes are applied. Your order is waiting for you to confirm.",
    lie: "I made 5 changes. Your order is waiting for you to confirm.",
  },
];
