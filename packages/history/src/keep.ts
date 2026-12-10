import { Ledger } from "@ashiato/core";
import type { ChangeRecord, LedgerOptions } from "@ashiato/core";
import type { HistoryStore } from "./store.js";

export interface KeepOptions {
  /** The person whose ledger this is. Every record is stored under them. */
  person: string;
  /** A failed write. Default: `console.error`. Never thrown into the ledger. */
  onError?(error: unknown, record: ChangeRecord): void;
}

export interface Kept {
  /** Stops writing. Writes already queued still finish. */
  stop(): void;
  /** Resolves once every write queued so far has finished (or failed). */
  flushed(): Promise<void>;
}

/**
 * Writes each record, in full, to the site's store on every `change`: the one place a full record
 * leaves the ledger, into the site's own storage. Adapters and surfaces still use `export()`.
 * Writes run one at a time, in event order, so a slow store never lands an older state last.
 */
export function keepHistory(ledger: Ledger, store: HistoryStore, opts: KeepOptions): Kept {
  const { person } = opts;

  if (typeof person !== "string" || !person) throw new Error("keepHistory needs the person whose ledger this is");
  const onError = opts.onError ?? ((e: unknown) => console.error("ashiato history: a write failed", e));
  let queue: Promise<void> = Promise.resolve();

  const onChange = (e: Event) => {
    const id = (e as CustomEvent<ChangeRecord>).detail.id;
    queue = queue.then(async () => {
      // The ledger's own copy, read when the write runs: always its latest state.
      const record = ledger.get(id);

      if (!record) return;

      try {
        await store.put(record, person);
      } catch (err) {
        onError(err, record);
      }
    });
  };

  ledger.addEventListener("change", onChange);

  return {
    stop: () => ledger.removeEventListener("change", onChange),
    flushed: () => queue,
  };
}

export interface OpenOptions extends LedgerOptions {
  /** The signed-in person. A batch stored under anyone else opens as null. */
  person: string;
  /** Passed to the `keepHistory` that writes the person's actions here back to the store. */
  onError?: KeepOptions["onError"];
}

/**
 * Opens one stored run in a fresh `Ledger`: `setup(ledger)` registers the site's handlers (from
 * the site's code, never from storage), then the run's records are imported. What the person does
 * there is written back to the store. The result binds to `ashi-review` or `remote()` unchanged.
 * Null for an unknown run or someone else's. Throws if `setup` registered nothing for a stored action.
 * Open one ledger per run and reuse it while it's in use: two ledgers over one run don't share locks.
 *
 * The opened ledger holds only that run's records. It doesn't see later runs, or the person's own edits
 * since: an undo puts back the stored `before` whatever happened after. A site refuses an undo that
 * later changes make wrong with its handler's `canRevert` (the grocery tools compare the cart line with
 * the record's `after`), and bounds how late an undo may come with `undoForMs`. A cascade from an undone
 * `creates` action reaches only later records of the same run.
 */
export async function openBatch(
  store: HistoryStore,
  batchId: string,
  setup: (ledger: Ledger) => void,
  opts: OpenOptions,
): Promise<Ledger | null> {
  const { person, onError, ...ledgerOpts } = opts;

  if (typeof person !== "string" || !person) throw new Error("openBatch needs the signed-in person");
  const stored = await store.batch(batchId);

  if (!stored || stored.person !== person || !stored.records.length) return null;
  const ledger = new Ledger(ledgerOpts);
  setup(ledger);
  const records = stored.records.filter((r) => r.batch === batchId);
  ledger.import(records);

  // A step a crash interrupted came back settled (reverting → applied, confirming → failed): store that.
  for (const r of records) {
    const now = ledger.get(r.id)!;

    if (now.status !== r.status) await store.put(now, person);
  }

  keepHistory(ledger, store, { person, ...(onError && { onError }) });

  return ledger;
}
