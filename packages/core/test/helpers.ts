import { Ledger } from "../src/index.js";
import type { Actor, Handler, LedgerOptions, RecordInput, Result, Risk } from "../src/index.js";

export const agent: Actor = { kind: "agent", name: "Shopping agent", via: "webmcp" };

/** Stands in for the site's server-side check of a WebAuthn assertion. */
export const PROOF = "assertion-signed-by-the-person";

export function seq(prefix = "c"): () => string {
  let n = 0;

  return () => `${prefix}${++n}`;
}

export function newLedger(opts: LedgerOptions = {}): Ledger {
  return new Ledger({ now: () => 1000, newId: seq(), verify: ({ proof }) => proof === PROOF, ...opts });
}

/** What the site's confirm step does after the person passes the verification step. */
export async function confirmAsPerson(ledger: Ledger, id: string): Promise<Result> {
  const c = ledger.challenge(id);

  if (!c.ok) return c;

  return ledger.confirm(id, PROOF);
}

/** A handler that records every call, for asserting apply/revert counts. */
export function spyHandler(risk: Risk = "reversible", extra: Partial<Handler> = {}) {
  const h = {
    risk,
    applied: [] as string[],
    reverted: [] as string[],
    apply(r: { id: string }) {
      h.applied.push(r.id);
    },
    revert(r: { id: string }) {
      h.reverted.push(r.id);
    },
    ...extra,
  };

  return h;
}

export function input(over: Partial<RecordInput> = {}): RecordInput {
  return {
    action: "cart.setQty",
    target: { id: "line-eggs", label: "Free-range eggs" },
    before: { qty: 1 },
    after: { qty: 2 },
    summary: "Eggs: 1 → 2 dozen",
    ...over,
  };
}

export function events(ledger: Ledger, type: string): unknown[] {
  const seen: unknown[] = [];
  ledger.addEventListener(type, (e) => seen.push((e as CustomEvent).detail));

  return seen;
}
