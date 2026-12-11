import { Ledger } from "@ashiato/core";
import type {
  Batch,
  Challenge,
  ChangeRecord,
  HumanDetail,
  HumanKind,
  Result,
  ReviewSource,
  ReviewSourceEvent,
  Summary,
  Target,
} from "@ashiato/core";

export type { HumanDetail, HumanKind };

/** The ledger events Ashiato's elements listen to: `ReviewSourceEvent`'s three, plus `human` (the announcer) and `active` (marks, presence). */
export type LedgerSourceEvent = ReviewSourceEvent | "human" | "active";

/** What `challenge(id)` returns: as `Ledger.challenge`. */
export type ChallengeResult = { ok: true; challenge: Challenge } | { ok: false; reason: string };

/**
 * Everything the five elements use on a ledger, and nothing else (decision D25). A `Ledger`
 * satisfies it unchanged. A proxy for a ledger that lives elsewhere (`remoteLedger` from
 * `@ashiato/remote`, whose ledger is on the site's server) implements it instead: it mirrors
 * `batch`, `current()`, `summary()` and `get()` from the server's stream, re-dispatches the five
 * events (each a `CustomEvent` whose `detail` is as the ledger's) and returns the server's results.
 * `challenge`, `decline` and `keep` may return a promise for that reason; `ashi-confirm` and `ashi-review` await them.
 * `confirm` still needs a proof the site's own `verify` accepts, wherever the ledger runs.
 */
export interface LedgerSource extends ReviewSource {
  get(id: string): ChangeRecord | undefined;
  challenge(id: string): ChallengeResult | Promise<ChallengeResult>;
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- exported API: the proof is opaque to the ledger
  confirm(id: string, proof: unknown): Promise<Result>;
  decline(id: string): Result | Promise<Result>;
  addEventListener(type: LedgerSourceEvent, listener: (event: Event) => void): void;
  removeEventListener(type: LedgerSourceEvent, listener: (event: Event) => void): void;
}

/** What `ashi-review` reports when the ledger refused or failed the person's action. */
export type RefusedKind = "revert" | "keep" | "revert-all";

/**
 * Detail of `ashi-review`'s `ashi-review-refused` event (bubbling, composed). `id` is the record's,
 * absent for `revert-all`. `reason` is the ledger's display text, never a code to branch on.
 */
export interface ReviewRefusedDetail {
  kind: RefusedKind;
  id?: string;
  reason: string;
}

/**
 * `ashi-review`'s site-written text. Every field is optional; defaults are generic. Accessible names
 * always add the item: a go-to-confirm button reads "<gotoLabel>: <summary>".
 */
export interface ReviewText {
  /** The panel heading. Default: "<agent> made <n> changes", or "<agent> is working" during a run. */
  title?(summary: Summary, batch: Batch): string;
  /** The heading when there is no run yet. Default: "Nothing changed yet". */
  empty?: string;
  /** The heading over the pinned list. It covers both kinds of entry (a flagged change, a held order), so it carries no count. Default: "Needs you". */
  pinTitle?: string;
  /**
   * The words for one step of lookups (the read records between two changes, or before the first or
   * after the last). Default: "Looked around <n> times". Site text, so a site can name what was
   * looked at: "Searched the store 4 times, read your cart".
   */
  reads?(records: readonly ChangeRecord[]): string;
  /**
   * The short line for a record in the pinned list (a flagged change still applied, or an irreversible
   * one waiting). Also the pinned button's accessible name, so it needs no "Show" or "Check". Default:
   * the record's summary.
   */
  pinned?(record: ChangeRecord): string;
  /** Footer while the changes can be undone. Default: "You can undo any of these." */
  reversibleNote?: string;
  /** Footer once the batch is final. Default: "These changes are final." */
  finalNote?: string;
  /** Note on each applied item of a final batch. Default: "Can't be undone now". */
  finalItem?: string;
  /** Note on a pending irreversible item. Default: "Only you can do this." */
  gateNote?(record: ChangeRecord): string;
  /**
   * Note on an irreversible item the person's side declined (not a cascade). `records` are the
   * records in view, so a site can say why: a site that cancels a run's order when the person undoes
   * a change in it says so here, not "You declined this". Default: "You declined this."
   */
  declinedNote?(record: ChangeRecord, records: readonly ChangeRecord[]): string;
  /** Site mode: the button that goes to the site's confirm step. Default: "Review and confirm". */
  gotoLabel?(record: ChangeRecord): string;
  /** Harness mode: text of the link to `confirm-href`. Default: "Confirm on the site". */
  harnessLink?(record: ChangeRecord): string;
  /**
   * Text (and accessible name) of the `review-href` link, where the person can review and undo on
   * the site: a read-only panel's way out (`actions="none"`). Default: "Review and undo on the site".
   */
  siteLink?(summary: Summary): string;
}

/** `ashi-presence`'s site-written text. Every field is optional; defaults are generic. */
export interface PresenceText {
  /**
   * While a run is going. `active` is the target the agent is on now, `scope` the element's `scope`
   * attribute ("" when absent). Default: "<agent> is working[ in <scope>][ · <active label>]".
   */
  working?(batch: Batch, active: Target | null, scope: string): string;
  /** Once the run has ended. Default: "<agent> finished · <n> changes[, <m> to check]". */
  finished?(summary: Summary, batch: Batch): string;
  /** Before any run. Default: "No agent here". */
  idle?: string;
}

/** WebAuthn request options, as JSON (base64url strings, what `@simplewebauthn/server` returns) or with binary fields. */
export type PasskeyRequestOptions = Omit<PublicKeyCredentialRequestOptions, "challenge" | "allowCredentials"> & {
  challenge: string | BufferSource;
  allowCredentials?: { id: string | BufferSource; type: "public-key"; transports?: string[] }[];
};

/**
 * `ashi-confirm`'s site hooks and text. Text fields are optional, with generic defaults, and a key
 * that is present but `undefined` means the default.
 *
 * The element checks all of this text for a record before it draws anything: `items` must return an
 * array of strings, every other text a string. If a function throws or returns anything else, the
 * element shows the record's own summary and says it can't be confirmed here: no list and no confirm
 * or passkey control, only "Not now". It logs the error once with `console.error` and recovers on the
 * next render that works. So text built from live data can't put a different order on screen than
 * the one the passkey approves: a passkey ceremony goes on only while the same record stays on screen
 * with the same text. If it changes, the prompt closes and nothing is confirmed. A source call that
 * fails leaves a usable panel with the reason, and Cancel stays usable while it waits for the passkey.
 */
export interface ConfirmOptions {
  /**
   * Needed for `verify="passkey"`. The site asks its server for WebAuthn request options bound to
   * this record and `challenge` (its `nonce` and `content`); the server issues its own random WebAuthn
   * challenge. `ashi-confirm` always sets `userVerification: "required"`, but the server must check user
   * verification, origin and RP ID itself: the element is not the control. If the element no longer
   * shows this record, undecided, with working text when this resolves, the result is dropped and no
   * prompt opens.
   */
  passkey?(challenge: Challenge, record: ChangeRecord): PasskeyRequestOptions | Promise<PasskeyRequestOptions>;
  /** The heading. Default: "Confirm: <summary>" while undecided. */
  title?(record: ChangeRecord): string;
  /** What is being confirmed. Default: the record's after text, if any, and who prepared it for what. */
  summary?(record: ChangeRecord): string;
  /**
   * What is being confirmed, line by line (an order's items), drawn as a list between the summary and the
   * buttons. Text only. Build it from the record's frozen `after`, never from live data. Default: no list.
   */
  items?(record: ChangeRecord): readonly string[];
  /** Visible text of the button that opens the verify step. Default: "Confirm". Its accessible name adds the summary. */
  actionLabel?(record: ChangeRecord): string;
  /** The verify step's description. Default: "Verify it's you with your passkey. Your agent can't do this step for you." */
  verifyNote?: string;
  /** Text once the record is decided (`confirmed`, `declined`, `expired`). Generic defaults. Shown as text, never announced. */
  outcome?(record: ChangeRecord): string;
  /**
   * Shown when the `record` attribute names nothing waiting to be confirmed here (an unknown id, or a
   * record that isn't irreversible), as on a standalone confirm page. Text only, no action.
   * Default: "Nothing to confirm here" and a generic line.
   */
  nothing?: { title: string; text: string };
}

/** Site-written text. Defaults are generic; a site usually replaces them with its own words. */
export interface ConnectOptions {
  /** Which elements bind to this ledger: those with `ledger="<name>"`. Defaults to every element without the attribute. */
  name?: string;
  /**
   * The provenance text of a `ashi-mark` badge, from the applied records on its target (oldest first).
   * Ashiato appends the fixed suffixes " · check this" and " · you kept this". Default: "Changed by agent".
   */
  markText?(records: ChangeRecord[]): string;
  announce?: {
    /** The one message `ashi-announcer` sends when a run ends. */
    batch?(summary: Summary, batch: Batch): string;
    /**
     * One line per human action. Return an empty string to say nothing. `detail` is the ledger's
     * `human` event detail. For `revert-all` (one "Undo all"), `record` is the first record it
     * reverted and `detail.records` holds them all, with `detail.failed` set if it stopped part way.
     */
    human?(kind: HumanKind, record: ChangeRecord, detail: HumanDetail): string;
    /**
     * One line when `ashi-review` reports that the person's undo, keep or Undo all was refused or
     * failed (its `ashi-review-refused` event). `record` is the record it was for, absent for
     * `revert-all`. A partial Undo all is not reported here: its `revert-all` human line says what stayed.
     */
    refused?(kind: RefusedKind, reason: string, record?: ChangeRecord): string;
  };
  /** `ashi-review` text. */
  review?: ReviewText;
  /** `ashi-confirm` hooks and text. */
  confirm?: ConfirmOptions;
  /** `ashi-presence` text. */
  presence?: PresenceText;
}

/** What an element is bound to. */
export interface Binding {
  /** What the elements read and act on: the `Ledger`, or a proxy for one elsewhere. */
  readonly source: LedgerSource;
  /** The `Ledger` itself when one was connected; `null` for any other source (such as a remote ledger). */
  readonly ledger: Ledger | null;
  readonly options: Readonly<ConnectOptions>;
  /** The target the agent is working on now, from the ledger's last `active` event. */
  readonly active: Target | null;
}

export const DEFAULT_NAME = "default";

interface Entry extends Binding {
  active: Target | null;
  off(): void;
}

const entries = new Map<string, Entry>();
const swaps = new EventTarget();

/**
 * Binds Ashiato elements to a ledger: a `Ledger`, or any `LedgerSource` (such as a remote ledger's
 * proxy). Call once at startup. Calling it again with the same name swaps the source, and bound
 * elements rebind. Returns a function that disconnects this source.
 */
export function connect(source: LedgerSource, options: ConnectOptions = {}): () => void {
  const name = options.name ?? DEFAULT_NAME;
  entries.get(name)?.off();

  const onActive = (e: Event) => {
    entry.active = ((e as CustomEvent).detail as Target | null) ?? null;
  };

  const entry: Entry = {
    source,
    ledger: source instanceof Ledger ? source : null,
    options: Object.freeze({ ...options }),
    active: null,
    off: () => source.removeEventListener("active", onActive),
  };

  source.addEventListener("active", onActive);
  entries.set(name, entry);
  swaps.dispatchEvent(new CustomEvent("swap", { detail: name }));

  return () => {
    if (entries.get(name) !== entry) return;
    entry.off();
    entries.delete(name);
    swaps.dispatchEvent(new CustomEvent("swap", { detail: name }));
  };
}

/** The ledger name an element binds to: its `ledger` attribute, else the default. */
export const nameFor = (host: Element) => host.getAttribute("ledger") || DEFAULT_NAME;

/**
 * Calls `fn` now with the host's binding (or null), again whenever that binding changes, and on each
 * listed ledger event. The host's `ledger` attribute is read when this is called: subscribe again if it changes.
 * Returns an unsubscribe function.
 */
export function subscribe(
  host: Element,
  events: readonly LedgerSourceEvent[],
  fn: (binding: Binding | null, event?: Event) => void,
): () => void {
  const name = nameFor(host);
  let bound: Entry | undefined;

  const onEvent = (e: Event) => {
    if (bound) fn(bound, e);
  };

  const bind = () => {
    for (const t of events) bound?.source.removeEventListener(t, onEvent);
    bound = entries.get(name);

    for (const t of events) bound?.source.addEventListener(t, onEvent);
    fn(bound ?? null);
  };

  const onSwap = (e: Event) => {
    if ((e as CustomEvent).detail === name) bind();
  };

  swaps.addEventListener("swap", onSwap);
  bind();

  return () => {
    swaps.removeEventListener("swap", onSwap);

    for (const t of events) bound?.source.removeEventListener(t, onEvent);
    bound = undefined;
  };
}
