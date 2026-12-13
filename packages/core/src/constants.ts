/**
 * The closed value sets of the public API, as frozen lists. The matching union types in `types.ts`
 * are checked against these in `test/api.test.ts`.
 */

/** Every record status (see the state machine in docs/SPEC.md). */
export const STATUSES = Object.freeze([
  "done",
  "applied",
  "reverting",
  "reverted",
  "pending",
  "confirming",
  "confirmed",
  "declined",
  "failed",
  "expired",
] as const);

/** The `kind` of a `human` event. */
export const HUMAN_KINDS = Object.freeze(["revert", "keep", "confirm", "decline", "revert-all"] as const);

/** Risks, lowest first. */
export const RISKS = Object.freeze(["read", "reversible", "irreversible"] as const);

/** Every event type a `Ledger` dispatches. */
export const LEDGER_EVENTS = Object.freeze(["change", "batchstart", "batchend", "human", "active"] as const);

export type LedgerEvent = (typeof LEDGER_EVENTS)[number];
