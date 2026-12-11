import type { Summary } from "./types.js";

/**
 * What tools return to the model. Counts only, never agent-supplied text.
 * Anything not done is said to be not done.
 */
export function agentText(s: Summary): string {
  const parts: string[] = [];

  if (s.applied) {
    parts.push(
      s.final
        ? `${s.applied} change(s) applied. They are final.`
        : `${s.applied} change(s) applied; the person can undo any of them.`,
    );
  }

  if (s.flagged) parts.push(`${s.flagged} flagged for review.`);

  if (s.reverted) parts.push(`${s.reverted} change(s) undone by the person. Do not report them as done.`);

  if (s.pending)
    parts.push(`${s.pending} action(s) waiting for the person to confirm on the site. Do not report this as done.`);

  if (s.confirmed) parts.push(`${s.confirmed} action(s) confirmed.`);

  if (s.failed)
    parts.push(
      `${s.failed} action(s) failed after the person confirmed and did not happen. Do not report them as done.`,
    );

  if (s.expired) parts.push(`${s.expired} action(s) expired before the person confirmed. Do not report them as done.`);

  if (s.declined) parts.push(`${s.declined} action(s) declined by the person. Do not retry without asking.`);

  return parts.length ? parts.join(" ") : "No changes applied.";
}

/**
 * The site's words for `statusLine()`, one function per count. Each is called only when its count
 * is above zero; a missing one uses the English default, and an empty string leaves that part out.
 * Site wording must keep the rule: never describe pending, failed, expired, undone or declined work as done.
 */
export interface StatusText {
  pending?(count: number): string;
  failed?(count: number): string;
  expired?(count: number): string;
  applied?(count: number, final: boolean): string;
  flagged?(count: number): string;
  reverted?(count: number): string;
  declined?(count: number): string;
  confirmed?(count: number): string;
  /** When no part has anything to say. */
  none?(): string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const DEFAULT_STATUS: Required<StatusText> = {
  pending: (n) =>
    n === 1
      ? "1 action is waiting for you to confirm. It is not done."
      : `${n} actions are waiting for you to confirm. They are not done.`,
  failed: (n) => `${plural(n, "action", "actions")} failed and did not happen.`,
  expired: (n) => `${plural(n, "action", "actions")} expired and did not happen.`,
  applied: (n, final) =>
    `${plural(n, "change", "changes")} applied. ${
      final
        ? n === 1
          ? "It is final."
          : "They are final."
        : n === 1
          ? "You can undo it."
          : "You can undo any of them."
    }`,
  flagged: (n) => `${n} flagged for you to check.`,
  reverted: (n) => `${plural(n, "change", "changes")} undone.`,
  declined: (n) => `${plural(n, "action", "actions")} declined. ${n === 1 ? "It" : "They"} did not happen.`,
  confirmed: (n) => `${plural(n, "action", "actions")} confirmed by you.`,
  none: () => "No changes.",
};

/**
 * The status line for the person (D52): what a host draws under the agent's reply as its own UI,
 * from the same `summary()` as `agentText()` (which is for the model). Counts only, never
 * agent-supplied text. What isn't done comes first, and is said to be not done.
 */
export function statusLine(s: Summary, text: StatusText = {}): string {
  const say = <K extends keyof StatusText>(key: K) => (text[key] ?? DEFAULT_STATUS[key]) as NonNullable<StatusText[K]>;

  const parts = [
    s.pending ? say("pending")(s.pending) : "",
    s.failed ? say("failed")(s.failed) : "",
    s.expired ? say("expired")(s.expired) : "",
    s.applied ? say("applied")(s.applied, s.final) : "",
    s.flagged ? say("flagged")(s.flagged) : "",
    s.reverted ? say("reverted")(s.reverted) : "",
    s.declined ? say("declined")(s.declined) : "",
    s.confirmed ? say("confirmed")(s.confirmed) : "",
  ].filter(Boolean);

  return parts.length ? parts.join(" ") : say("none")();
}
