/** Values: `RISKS`. */
export type Risk = "read" | "reversible" | "irreversible";

/** Values: `STATUSES`. */
export type Status =
  | "done" // read, logged only
  | "applied" // reversible, undoable
  | "reverting" // undo in progress
  | "reverted"
  | "pending" // irreversible, waiting for the person
  | "confirming" // verification or apply in progress
  | "confirmed"
  | "declined"
  | "failed" // the person confirmed, but the action did not happen
  | "expired"; // the person did not confirm before `expiresAt`

export interface Actor {
  kind: "agent" | "person";
  /** A label only. Not verified. */
  name: string;
  /** How the action arrived. Open, so a future protocol adapter can name itself without a core change. */
  via: "webmcp" | "ui-sdk" | "mcp" | "api" | (string & {});
  /** Verified operator, set only by the Web Bot Auth adapter (later). Callers cannot set it. */
  operator?: string;
}

export interface Target {
  id: string;
  label: string;
}

export interface ChangeRecord {
  /** Random and unique. Handlers should use it as the idempotency key for the real action. */
  id: string;
  /** One agent run. */
  batch: string;
  /** Monotonic order within this ledger. */
  seq: number;
  actor: Actor;
  /** The person's words: "Reorder my usual groceries". */
  intent: string;
  /** "cart.substitute" */
  action: string;
  target: Target;
  /** Required for a reversible action. Missing means not reversible. */
  before?: unknown;
  after: unknown;
  risk: Risk;
  /** Human-readable: "Swapped oat milk for almond milk". Used in accessible names. */
  summary: string;
  beforeText?: string;
  afterText?: string;
  /** A judgment call the agent admits to. */
  flag?: { reason: string };
  status: Status;
  reviewed: boolean;
  at: number;
  /** A pending record can't be confirmed after this time. */
  expiresAt?: number;
  /**
   * A reversible record can't be undone after this time: `revert` and `revertAll` refuse, and it stays
   * `applied`. The earlier of the call's `reversibleUntil` and the action's `at + undoForMs`.
   */
  reversibleUntil?: number;
  /**
   * Set when the record is confirmed: the highest `seq` in the ledger at that moment. It keeps the
   * order changes reached the site across `import()`: the confirm landed after every record up to
   * this `seq` and before every later one, which decides which undo on its target comes first.
   */
  confirmedAfterSeq?: number;
  revertedBy?: "person" | "cascade";
  declinedBy?: "person" | "cascade";
  /** Why a confirmed action failed. */
  error?: string;
  /** References to this action in other systems, set by adapters. See `ExternalRef`. */
  refs?: ExternalRef[];
}

/**
 * A reference to this action in another system, e.g. `{ kind: "ap2-mandate", id: "…" }`. The core
 * never interprets `kind`: an adapter names its own, so several protocols can each add one without a
 * core change. Treat as sensitive: `export()` drops `refs` by default.
 */
export interface ExternalRef {
  /** Namespaced by the adapter that sets it, e.g. "ap2-mandate". */
  kind: string;
  id: string;
}

/** What a caller passes to `record()`. Any other key is ignored. */
export interface RecordInput {
  action: string;
  target: Target;
  before?: unknown;
  after: unknown;
  /** Optional. Can only raise the risk the site registered for the action, never lower it. */
  risk?: Risk;
  /** Required unless the action's `describe` provides it. */
  summary?: string;
  beforeText?: string;
  afterText?: string;
  flag?: { reason: string };
  expiresAt?: number;
  /** Reversible records only. Can only shorten the action's `undoForMs`, never extend it. */
  reversibleUntil?: number;
  /** Only `kind` and `id` are kept; both must be non-empty strings. */
  refs?: ExternalRef[];
}

export type DisplayText = Pick<ChangeRecord, "summary"> & Partial<Pick<ChangeRecord, "beforeText" | "afterText">>;

export interface Handler {
  /** The lowest risk this action can have. Set by the site, not the agent. */
  risk: Risk;
  /** Required unless `risk` is "read". */
  apply?(record: ChangeRecord): void | Promise<void>;
  /** Required for "reversible". */
  revert?(record: ChangeRecord): void | Promise<void>;
  /** Reverting this action also reverts later applied records, and declines later pending ones, on the same target. */
  creates?: boolean;
  /** Site-written display text, so what the person reads isn't agent-written. */
  describe?(input: RecordInput): DisplayText;
  /** How long after `at` a reversible record of this action can be undone. Sets `reversibleUntil`. */
  undoForMs?: number;
  /**
   * The live value of the record's target, in the same shape as `record.after`. Before an undo (and each
   * step of `revertAll`), after the later-change check and before `canRevert`, the ledger compares it with
   * `after`; if they differ, something outside the ledger (the person's own edit) changed the target
   * since, and the undo is refused. A throw or a timeout refuses too. Not called for cascaded records.
   */
  // oxlint-disable-next-line anti-slop/no-unknown-returns -- the site's live value: any shape `after` has, compared by content
  current?(record: ChangeRecord): unknown | Promise<unknown>;
  /**
   * Called before `revert` (and each step of `revertAll`) under the same lock, e.g. to refuse an undo
   * the person's later edits would conflict with. Only `true` lets the undo run; `false` or a string
   * (the reason, shown to the person) refuses, and so does a throw.
   */
  canRevert?(record: ChangeRecord): boolean | string | Promise<boolean | string>;
}

export type Result = { ok: true } | { ok: false; reason: string };

/**
 * What `revertAll()` returns: a `Result` plus how many records this call reverted (its own undos
 * and their cascades). `ok: false` with `reverted > 0` means it stopped part way at a failed undo.
 */
export type RevertAllResult = Result & { reverted: number };

/** What a person did. Values: `HUMAN_KINDS`. `revert-all` is one `revertAll()` call, however many records it reverted. */
export type HumanKind = "revert" | "keep" | "confirm" | "decline" | "revert-all";

/** The `detail` of a `human` event. Records are copies. */
export type HumanDetail =
  | { kind: Exclude<HumanKind, "revert-all">; record: ChangeRecord }
  | {
      kind: "revert-all";
      batch: string;
      /** Every record this call reverted, by the person or by cascade, in the order it reverted them. */
      records: ChangeRecord[];
      /** Set when it stopped at a failed undo: that record (still `applied`) and why. */
      failed?: { record: ChangeRecord; reason: string };
    };

export interface Batch {
  id: string;
  intent: string;
  actor: Actor;
  running: boolean;
}

/** What the person's verification step signs or checks. Single use. */
export interface Challenge {
  recordId: string;
  nonce: string;
  /** Canonical JSON of `{ action, target, after }`: exactly what is being confirmed. */
  content: string;
  expiresAt?: number;
}

/** Site-supplied check, e.g. server-side verification of a WebAuthn assertion over `challenge`. */
export type Verify = (req: {
  record: ChangeRecord;
  challenge: Challenge;
  proof: unknown;
}) => boolean | Promise<boolean>;

export interface Summary {
  applied: number;
  reverted: number;
  /** Flagged, not yet reviewed, and still applied or pending. */
  flagged: number;
  reads: number;
  pending: number;
  confirmed: number;
  declined: number;
  failed: number;
  expired: number;
  /** Reversible records in view. */
  total: number;
  /** An action in the latest batch was confirmed, so its changes can no longer be undone. */
  final: boolean;
}

export interface ExportOptions {
  /** Defaults to the records in view (see `current()`). */
  batch?: string;
  /** Defaults to `redactValues`: an allow-list of labels and text, no raw values. */
  redact?: (record: ChangeRecord) => ChangeRecord;
}

/** The ledger events a review surface listens to. */
export type ReviewSourceEvent = "change" | "batchstart" | "batchend";

/**
 * The only surface `ashi-review` uses (decision D3). `Ledger` satisfies it. An MCP App can supply a
 * proxy instead: `export()` records from `structuredContent`, and undo and keep through `tools/call`.
 * It has no way to confirm, decline or record, so a review surface never can.
 */
export interface ReviewSource {
  readonly batch: Batch | null;
  /** The latest batch, plus undecided records from earlier ones. In record order. */
  current(): ChangeRecord[];
  summary(): Summary;
  revert(id: string): Promise<Result>;
  revertAll(opts?: { batch?: string }): Promise<RevertAllResult>;
  keep(id: string): Result | Promise<Result>;
  addEventListener(type: ReviewSourceEvent, listener: (event: Event) => void): void;
  removeEventListener(type: ReviewSourceEvent, listener: (event: Event) => void): void;
}
