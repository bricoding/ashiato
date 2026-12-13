import type { ChangeRecord } from "./types.js";

const KEEP = [
  "id",
  "batch",
  "seq",
  "intent",
  "action",
  "risk",
  "summary",
  "beforeText",
  "afterText",
  "flag",
  "status",
  "reviewed",
  "at",
  "expiresAt",
  "reversibleUntil",
  "revertedBy",
  "declinedBy",
  "error",
] as const;

/**
 * Default export redaction, an allow-list: ids, labels and display text, no raw values
 * (`before`, `after`, `refs`) and no verified identity (`actor.operator`).
 * Display text is meant to be site-written (see `Handler.describe`).
 */
export function redactValues(record: ChangeRecord): ChangeRecord {
  const kept = Object.fromEntries(KEEP.flatMap((key) => (record[key] === undefined ? [] : [[key, record[key]]])));

  return {
    actor: { kind: record.actor.kind, name: record.actor.name, via: record.actor.via },
    target: { id: record.target.id, label: record.target.label },
    ...kept,
  } as ChangeRecord;
}
