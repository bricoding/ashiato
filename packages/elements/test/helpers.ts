import { Ledger } from "@ashiato/core";
import type { Actor, ChangeRecord, RecordInput } from "@ashiato/core";

export const agent: Actor = { kind: "agent", name: "Shopping agent", via: "webmcp" };

/** Stands in for the site's server-side check of a WebAuthn assertion. */
export const PROOF = "assertion-signed-by-the-person";

export function grocerLedger(opts: { revert?: (r: ChangeRecord) => void | Promise<void> } = {}): Ledger {
  let n = 0;
  const ledger = new Ledger({ newId: () => `c${++n}`, verify: ({ proof }) => proof === PROOF });
  const noop = () => {};

  ledger.register("history.read", { risk: "read" });
  ledger.register("cart.add", { risk: "reversible", creates: true, apply: noop, revert: opts.revert ?? noop });
  ledger.register("cart.setQty", { risk: "reversible", apply: noop, revert: noop });
  ledger.register("order.place", { risk: "irreversible", apply: noop });

  return ledger;
}

export const add = (sku: string, label: string, over: Partial<RecordInput> = {}): RecordInput => ({
  action: "cart.add",
  target: { id: `line-${sku}`, label },
  before: { sku, qty: 0 },
  after: { sku, qty: 1 },
  summary: `Added ${label}`,
  ...over,
});

export const order: RecordInput = {
  action: "order.place",
  target: { id: "order", label: "Order" },
  after: {},
  summary: "Place the order",
};

export async function confirmAsPerson(ledger: Ledger, r: ChangeRecord) {
  ledger.challenge(r.id);

  return ledger.confirm(r.id, PROOF);
}

/** Mounts markup in a fresh container and returns it. */
export function mount(html: string): HTMLElement {
  document.body.replaceChildren();
  const div = document.createElement("div");
  div.innerHTML = html;
  document.body.append(div);

  return div;
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/**
 * A `LedgerSource` that is not a `Ledger`: the ledger's members behind a proxy, with its events
 * re-dispatched, as a remote ledger is. With `delayMs`, keep, challenge, confirm and decline resolve later.
 */
export function proxyOf(ledger: Ledger, delayMs?: number) {
  const t = new EventTarget();

  for (const type of ["change", "batchstart", "batchend", "human", "active"]) {
    ledger.addEventListener(type, (e) => t.dispatchEvent(new CustomEvent(type, { detail: (e as CustomEvent).detail })));
  }

  const later = <T>(f: () => T | Promise<T>): Promise<T> =>
    delayMs === undefined
      ? Promise.resolve(f())
      : new Promise<T>((ok, no) => setTimeout(() => Promise.resolve().then(f).then(ok, no), delayMs));

  Object.defineProperty(t, "batch", { get: () => ledger.batch });

  return Object.assign(t as EventTarget & { readonly batch: Ledger["batch"] }, {
    current: () => ledger.current(),
    summary: () => ledger.summary(),
    get: (id: string) => ledger.get(id),
    revert: (id: string) => ledger.revert(id),
    revertAll: (o?: { batch?: string }) => ledger.revertAll(o),
    keep: (id: string) => later(() => ledger.keep(id)),
    challenge: (id: string) => later(() => ledger.challenge(id)),
    confirm: (id: string, proof: unknown) => later(() => ledger.confirm(id, proof)),
    decline: (id: string) => later(() => ledger.decline(id)),
  });
}
