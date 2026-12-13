import { Ledger } from "@ashiato/core";
import type {
  Batch,
  ChangeRecord,
  HumanDetail,
  HumanKind,
  ReviewSource,
  ReviewSourceEvent,
  Summary,
  Target,
} from "@ashiato/core";

export type { HumanDetail, HumanKind };

/** The ledger events Ashiato's elements listen to: `ReviewSourceEvent`'s three, plus `human` (the announcer) and `active` (the target the agent is on now). */
export type LedgerSourceEvent = ReviewSourceEvent | "human" | "active";

/**
 * Everything the three elements use on a ledger, and nothing else (decision D25). A `Ledger`
 * satisfies it unchanged. A proxy for a ledger that lives elsewhere (`remoteLedger` from
 * `@ashiato/remote`, whose ledger is on the site's server) implements it instead: it mirrors
 * `batch`, `current()`, `summary()` and `get()` from the server's stream, re-dispatches the events
 * (each a `CustomEvent` whose `detail` is as the ledger's) and returns the server's results.
 * `keep` may return a promise for that reason; `ashi-review` awaits it. No element can confirm or
 * decline: that is the site's own step, checked by its server.
 */
export interface LedgerSource extends ReviewSource {
  get(id: string): ChangeRecord | undefined;
  addEventListener(type: LedgerSourceEvent, listener: (event: Event) => void): void;
  removeEventListener(type: LedgerSourceEvent, listener: (event: Event) => void): void;
}

/**
 * Detail of `ashi-review`'s `ashi-review-refused` event (bubbling, composed). `id` is the record's,
 * absent for `revert-all`. `reason` is the ledger's display text, never a code to branch on.
 */
export interface ReviewRefusedDetail {
  kind: "revert" | "keep" | "revert-all";
  id?: string;
  reason: string;
}

/**
 * The site's words for the elements. Every key is optional and the defaults are generic. A string may
 * contain `{agent}`, filled with the name of the batch's actor. A function that returns `undefined`
 * uses the default; `""` shows or says nothing. Accessible names always add the item: the go-to
 * button reads "<gotoLabel>: <summary>".
 */
export interface ConnectText {
  /**
   * The provenance badge of an `ashi-mark`. A map is keyed by the action of the oldest applied record
   * on the target; an action not in it gets the default. Ashiato appends " · check this" and
   * " · you kept this". Default: "Changed by agent".
   */
  mark?: string | Record<string, string>;
  /** `ashi-review`'s heading during a run. Default: "{agent} is working". */
  working?: string;
  /**
   * The heading once the run has ended and at least one change is still applied. Other cases (nothing
   * changed, everything undone, only actions waiting) keep the built-in wording. Default: "{agent} made <n> changes".
   */
  title?: string;
  /** Footer while the changes can be undone. Default: "You can undo any of these." */
  reversibleNote?: string;
  /** Footer once the batch is final. Default: "These changes are final." */
  finalNote?: string;
  /** Note on a pending irreversible item. Default: "Only you can do this." */
  gateNote?: string;
  /** Site mode: the button that goes to the site's confirm step. Default: "Review and confirm". */
  gotoLabel?: string;
  /** Harness mode: text of the link to `confirm-href`. Default: "Confirm on the site". */
  harnessLink?: string;
  /**
   * Text (and accessible name) of the `review-href` link, where the person can review and undo on
   * the site: a read-only panel's way out (`actions="none"`). Default: "Review and undo on the site".
   */
  siteLink?: string | ((summary: Summary) => string | undefined);
  /**
   * Note on an irreversible item the person's side declined (not a cascade). `records` are the
   * records in view, so a site can say why. Default: "You declined this."
   */
  declinedNote?: string | ((record: ChangeRecord, records: readonly ChangeRecord[]) => string | undefined);
  /**
   * The short line for a record in the pinned list (a flagged change still applied, or an irreversible
   * one waiting). Also the pinned button's accessible name, so it needs no "Show" or "Check". Default:
   * the record's summary.
   */
  pinned?: (record: ChangeRecord) => string | undefined;
  /** The one message `ashi-announcer` sends when a run ends. Default: a count sentence ("<agent> made 2 changes."). */
  batch?: string | ((summary: Summary, batch: Batch) => string | undefined);
  /**
   * One line per human action; `""` says nothing. `detail` is the ledger's `human` event detail. For
   * `revert-all` (one "Undo all"), `record` is the first record it reverted and `detail.records` holds
   * them all, with `detail.failed` set if it stopped part way.
   */
  human?: (kind: HumanKind, record: ChangeRecord, detail: HumanDetail) => string | undefined;
}

export interface ConnectOptions {
  /** Which elements bind to this ledger: those with `ledger="<name>"`. Defaults to every element without the attribute. */
  name?: string;
  text?: ConnectText;
}

/** Fills `{agent}` in a site string with the batch's actor name. */
export const fillAgent = (s: string, batch: Batch | null | undefined): string =>
  s.replaceAll("{agent}", () => batch?.actor.name ?? "the agent");

/** A site's string (with `{agent}` filled) or a function's result; `undefined` means the site gave none, so use the default. */
export function siteText<A extends unknown[]>(
  v: string | ((...args: A) => string | undefined) | undefined,
  batch: Batch | null | undefined,
  ...args: A
): string | undefined {
  if (v === undefined) return undefined;

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- site config is a string or a function; instanceof fails across frames
  return typeof v === "string" ? fillAgent(v, batch) : v(...args);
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
