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
