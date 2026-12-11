/**
 * D45 (B, 2026-11-25; extended B, 2026-12-02, finding M): a waiting order is cancelled when the cart
 * changes after it was prepared, so the person sees at most one current order and a passkey only
 * ever approves a fixed one. Two causes: the person undoes anything in the order's run, or the agent
 * records any later reversible cart change (any run). The agent prepares a new order from the
 * current cart. Site behaviour, not core: the site that owns the ledger calls `ledger.decline(orderId)`
 * after the event settles (from the ledger's `human` and `change` events, never inside a handler).
 * Used by the grocery page, the React and Vue examples and the sample MCP server.
 */
import type { ChangeRecord, HumanDetail, Ledger } from "@ashiato/core";

/** What the announcer says for such a decline (through the site's `announce.human`). */
export const ORDER_CANCELLED_TEXT =
  "The order was cancelled because the cart changed. Ask the agent to prepare it again.";

/** What ashi-confirm shows for it (the site's `confirm.outcome`). */
export const ORDER_CANCELLED_OUTCOME =
  "This order was cancelled because the cart changed. Ask the agent to prepare it again.";

/** What the agent's next tool result says, once. */
export const ORDER_CANCELLED_AGENT =
  "The person undid a change in the cart, so the pending order was cancelled (declined) and was not placed. If they still want it, prepare it again from the current cart with place_order.";

/** What the agent's next tool result says, once, when its own later cart change cancelled the order. */
export const ORDER_REPLACED_AGENT =
  "The cart changed after the order was prepared, so that order was cancelled and was not placed. Prepare it again with place_order when the cart is ready.";

/** What `ashi-review` says on an order the agent's later cart change cancelled. */
export const ORDER_REPLACED_NOTE = "Replaced: the cart changed after this order was prepared.";

const undoneIn = (r: ChangeRecord, records: readonly ChangeRecord[]) =>
  records.some((x) => x.batch === r.batch && x.status === "reverted");

/** A reversible cart change recorded after the order and still in force. */
const replacedBy = (r: ChangeRecord, records: readonly ChangeRecord[]) =>
  records.some((x) => x.risk === "reversible" && x.seq > r.seq && x.status !== "reverted");

/**
 * `ashi-review`'s note on a declined order (the site's `review.declinedNote`). Every undo in a run
 * declines its waiting order, and so does the agent's later cart change, so a declined order with
 * either was cancelled by the site, not declined by the person.
 */
export const orderDeclinedNote = (r: ChangeRecord, records: readonly ChangeRecord[]): string =>
  undoneIn(r, records) ? ORDER_CANCELLED_OUTCOME : replacedBy(r, records) ? ORDER_REPLACED_NOTE : "You declined this.";

const batchOf = (d: HumanDetail) => (d.kind === "revert-all" ? d.batch : d.kind === "revert" ? d.record.batch : null);

/**
 * On the ledger's owner (page or server): declines the waiting `order.place` records (pending or
 * failed) of a batch once the person undid anything in it, and every one prepared before a reversible
 * change the agent records. `notice()` returns the agent's line once per new decline.
 */
export function declineOrderOnUndo(ledger: Ledger, opts: { action?: string } = {}) {
  const action = opts.action ?? "order.place";
  const untold = { undo: false, replaced: false };

  const waiting = (r: ChangeRecord) => r.action === action && (r.status === "pending" || r.status === "failed");

  const onHuman = (e: Event) => {
    const batch = batchOf((e as CustomEvent<HumanDetail>).detail);

    if (!batch) return;
    // After this event's dispatch, so the undo's own line is said first and its state has settled.
    queueMicrotask(() => {
      for (const r of ledger.current()) {
        if (r.batch !== batch || !waiting(r)) continue;

        if (ledger.decline(r.id).ok) untold.undo = true;
      }
    });
  };

  const onChange = (e: Event) => {
    const change = (e as CustomEvent<ChangeRecord>).detail;

    if (change.risk !== "reversible" || change.status !== "applied") return;
    queueMicrotask(() => {
      for (const r of ledger.current()) {
        if (r.seq >= change.seq || !waiting(r)) continue;

        if (ledger.decline(r.id).ok) untold.replaced = true;
      }
    });
  };

  ledger.addEventListener("human", onHuman);
  ledger.addEventListener("change", onChange);

  return {
    /** The agent's line, once after each decline this made; "" otherwise. */
    notice(): string {
      const lines = [untold.undo && ORDER_CANCELLED_AGENT, untold.replaced && ORDER_REPLACED_AGENT].filter(Boolean);
      untold.undo = untold.replaced = false;

      return lines.join(" ");
    },
    dispose: () => {
      ledger.removeEventListener("human", onHuman);
      ledger.removeEventListener("change", onChange);
    },
  };
}

/**
 * On any surface that words the person's lines (a local or remote ledger): tells whether a declined
 * order was cancelled by the site, either because the person undid something in its run or because
 * the agent changed the cart after it was prepared (see `orderDeclinedNote`).
 */
export function orderCancelledBySite(source: EventTarget & { current(): ChangeRecord[] }) {
  const undone = new Set<string>();
  source.addEventListener("human", (e) => {
    const batch = batchOf((e as CustomEvent<HumanDetail>).detail);

    if (batch) undone.add(batch);
  });

  return (r: ChangeRecord) =>
    r.risk === "irreversible" && r.status === "declined" && (undone.has(r.batch) || replacedBy(r, source.current()));
}
