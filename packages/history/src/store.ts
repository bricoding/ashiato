import type { Actor, ChangeRecord, Status, Summary } from "@ashiato/core";

/** One stored run: whose it is, and its records in full, in `seq` order. */
export interface StoredBatch {
  id: string;
  person: string;
  records: ChangeRecord[];
}

/** One line of a person's history: a run and its counts. */
export interface BatchEntry {
  id: string;
  person: string;
  intent: string;
  actor: Actor;
  /** When its first record was made. `list({ before })` pages on this. */
  at: number;
  /** When its latest record was made. */
  last: number;
  summary: Summary;
}

/**
 * Where a site keeps full records, written by the site. Storage, retention and encryption are the
 * site's: records hold `before` and `after` (and `refs`), so treat the store like order data.
 * Every method may be sync or async.
 */
export interface HistoryStore {
  /** Insert or replace the record with this id, under the person whose run it is. */
  put(record: ChangeRecord, person: string): void | Promise<void>;
  /** One run, or undefined if the store has none with this id. */
  batch(id: string): StoredBatch | undefined | Promise<StoredBatch | undefined>;
  /** One person's runs, newest first: those whose first record is before `before`, at most `limit`. */
  list(opts: { person: string; before?: number; limit: number }): BatchEntry[] | Promise<BatchEntry[]>;
}

const count = (records: ChangeRecord[], ...statuses: Status[]) =>
  records.filter((r) => statuses.includes(r.status)).length;

/**
 * Counts for one stored run, as `ledger.summary()` counts its view. A pending or failed record past
 * its `expiresAt` counts as expired, as the ledger's sweep would make it on the next read.
 */
export function summaryOf(records: ChangeRecord[], now = Date.now()): Summary {
  const rs = records.map((r) =>
    (r.status === "pending" || r.status === "failed") && r.expiresAt !== undefined && now > r.expiresAt
      ? { ...r, status: "expired" as const }
      : r,
  );

  return {
    applied: count(rs, "applied"),
    reverted: count(rs, "reverted"),
    flagged: rs.filter((r) => r.flag && !r.reviewed && (r.status === "applied" || r.status === "pending")).length,
    reads: rs.filter((r) => r.risk === "read").length,
    pending: count(rs, "pending", "confirming"),
    confirmed: count(rs, "confirmed"),
    declined: count(rs, "declined"),
    failed: count(rs, "failed"),
    expired: count(rs, "expired"),
    total: rs.filter((r) => r.risk === "reversible").length,
    final: rs.some((r) => r.status === "confirmed"),
  };
}

/** A reference store in memory, for tests and examples. Everything it returns is a copy. */
export function memoryStore(opts: { now?: () => number } = {}): HistoryStore {
  const now = opts.now ?? Date.now;
  const batches = new Map<string, { person: string; records: Map<string, ChangeRecord> }>();
  const sorted = (b: { records: Map<string, ChangeRecord> }) => [...b.records.values()].sort((x, y) => x.seq - y.seq);

  return {
    put(record, person) {
      let b = batches.get(record.batch);

      if (!b) batches.set(record.batch, (b = { person, records: new Map() }));

      if (b.person !== person) throw new Error(`Batch "${record.batch}" belongs to someone else`);
      b.records.set(record.id, structuredClone(record));
    },
    batch(id) {
      const b = batches.get(id);

      return b && { id, person: b.person, records: structuredClone(sorted(b)) };
    },
    list({ person, before, limit }) {
      const out: BatchEntry[] = [];

      for (const [id, b] of batches) {
        if (b.person !== person) continue;
        const records = sorted(b);
        const first = records[0];

        if (!first || (before !== undefined && first.at >= before)) continue;
        out.push(
          structuredClone({
            id,
            person,
            intent: first.intent,
            actor: first.actor,
            at: first.at,
            last: records.at(-1)!.at,
            summary: summaryOf(records, now()),
          }),
        );
      }

      return out.sort((x, y) => y.at - x.at).slice(0, Math.max(0, limit));
    },
  };
}
