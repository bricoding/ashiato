import type { Batch, ChangeRecord, Summary } from "@ashiato/core";
import { nameFor, siteText, subscribe } from "./connect.js";
import type { Binding, ConnectText, HumanDetail, HumanKind, LedgerSource, ReviewRefusedDetail } from "./connect.js";

const EVENTS = ["batchend", "human"] as const;
const REGION_CLASS = "ashi-announcer-region";
const DEFAULT_GAP_MS = 700;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

function defaultBatchText(s: Summary, batch: Batch): string {
  const parts = [
    s.applied
      ? `${batch.actor.name} made ${s.applied} ${plural(s.applied, "change", "changes")}.`
      : `${batch.actor.name} made no changes.`,
  ];

  if (s.flagged) parts.push(`${s.flagged} ${plural(s.flagged, "needs", "need")} a look.`);

  if (s.pending)
    parts.push(`${s.pending} ${plural(s.pending, "action is", "actions are")} waiting for you to confirm.`);

  if (s.failed) parts.push(`${s.failed} ${plural(s.failed, "action", "actions")} didn't go through.`);

  return parts.join(" ");
}

/** The line for one human action: the site's `text.human`, else the built-in wording. */
export function humanLine(
  text: ConnectText | undefined,
  kind: HumanKind,
  r: ChangeRecord,
  detail: HumanDetail,
): string {
  return text?.human?.(kind, r, detail) ?? defaultHumanText(kind, r, detail);
}

export function defaultHumanText(kind: HumanKind, r: ChangeRecord, detail?: HumanDetail): string {
  if (detail?.kind === "revert-all") {
    const n = detail.records.length;
    const stopped = detail.failed ? ` Couldn't undo ${detail.failed.record.summary}.` : "";

    return `Undid ${n} ${plural(n, "change", "changes")}.${stopped}`;
  }

  if (kind === "revert-all") return "Undone: all changes.";

  const verbs: Record<Exclude<HumanKind, "revert-all">, string> = {
    revert: "Undone",
    keep: "Kept",
    confirm: "Confirmed",
    decline: "Declined",
  };

  return `${verbs[kind]}: ${r.summary}.`;
}

function refusedText(kind: ReviewRefusedDetail["kind"], reason: string, r?: ChangeRecord): string {
  if (kind === "revert-all") return `Undo all didn't run: ${reason}`;
  const verb = kind === "revert" ? "Couldn't undo" : "Couldn't keep";

  return r ? `${verb}: ${r.summary}. ${reason}` : `${verb}. ${reason}`;
}

/** A line answering the person waits until the page's other live regions have been quiet this long. */
const QUIET_MS = 600;

/** ...but never longer than this after the person's action. */
const MAX_WAIT_MS = 2000;
const LIVE = "[aria-live]:not([aria-live=off]), [role=status], [role=alert], [role=log]";

/** One queued line. `person` marks a line answering the person's own action, with when it was queued. */
interface Line {
  message: string;
  person?: number;
}

/** Which announcer speaks for each ledger. Only one does; the rest wait. */
const speakers = new Map<LedgerSource, AshiAnnouncer>();
const waiting = new Set<AshiAnnouncer>();

/**
 * `<ashi-announcer>` is the page's only live region. Silent during a run, one summary at `batchend`,
 * then one line per human action (undo, keep, confirm, decline, and one for an "Undo all"), queued with a minimum gap.
 * It also says one line when a `ashi-review` bound to the same ledger name reports a refused or failed
 * action (`ashi-review-refused` on its document), in built-in wording.
 * Each message is also dispatched as a bubbling `ashi-announce` event (`detail` is the text).
 * Attributes: `politeness` (`polite` | `assertive`), `min-gap-ms` (default 700), `ledger`.
 */
export class AshiAnnouncer extends HTMLElement {
  static observedAttributes = ["politeness", "ledger"];
  #binding: Binding | null = null;
  #off: (() => void) | undefined;
  #region: HTMLElement | null = null;
  #queue: Line[] = [];
  /** When another live region on the page (a store theme's cart count, say) last changed. */
  #others = -Infinity;
  #watch: MutationObserver | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #busy = false;

  #doc: Document | null = null;

  connectedCallback(): void {
    this.#doc = this.ownerDocument;
    this.#doc.addEventListener("ashi-review-refused", this.#onRefused);
    // The page's own live regions: a line answering the person waits for them (run 8 A: a theme's
    // cart count spoke half a second after an Undo, and VoiceOver dropped ours for it).
    this.#watch = new MutationObserver((ms) => {
      for (const m of ms) {
        const el = m.target instanceof Element ? m.target : m.target.parentElement;
        const region = el?.closest(LIVE);

        if (region && !this.contains(region)) {
          this.#others = performance.now();

          return;
        }
      }
    });
    this.#watch.observe(this.#doc.documentElement, { subtree: true, childList: true, characterData: true });
    this.#bind();
  }

  disconnectedCallback(): void {
    this.#doc?.removeEventListener("ashi-review-refused", this.#onRefused);
    this.#doc = null;
    this.#watch?.disconnect();
    this.#watch = null;
    this.#off?.();
    this.#off = undefined;
    this.#release();
    this.#region?.remove();
    this.#region = null;
    this.#binding = null;
    clearTimeout(this.#timer);
    this.#busy = false;
    this.#queue = [];
  }

  attributeChangedCallback(name: string): void {
    if (!this.isConnected) return;

    if (name === "ledger") this.#bind();
    else this.#syncRegion();
  }

  /** Queue one message. Sites normally never call this: the ledger drives it. */
  say(message: string): void {
    this.#enqueue({ message });
  }

  /** A line answering the person's own action: said once the page's other live regions are quiet. */
  #answer(message: string): void {
    this.#enqueue({ message, person: performance.now() });
  }

  #enqueue(line: Line): void {
    if (!line.message || !this.#speaking()) return;
    this.#queue.push(line);
    this.#drain();
  }

  #bind(): void {
    this.#off?.();
    this.#off = subscribe(this, EVENTS, (b, e) => {
      if (!e) {
        // Rebinding keeps the region (if this one still speaks), so it isn't re-inserted just before it talks.
        this.#release();
        this.#binding = b;
        this.#claim();

        return;
      }

      if (!b || !this.#speaking()) return;

      if (e.type === "batchend") {
        const batch = (e as CustomEvent<Batch>).detail;
        const site = b.options.text?.batch;
        const s = b.source.summary();

        this.say(siteText(site, batch, s, batch) ?? defaultBatchText(s, batch));
      } else {
        const detail = (e as CustomEvent<HumanDetail>).detail;
        const record = detail.kind === "revert-all" ? detail.records[0]! : detail.record;
        this.#answer(humanLine(b.options.text, detail.kind, record, detail));
      }
    });
  }

  /** A ashi-review on the same ledger name could not do the person's action. */
  #onRefused = (e: Event): void => {
    const b = this.#binding;
    const source = e.composedPath()[0];

    if (!b || !(source instanceof Element) || source.localName !== "ashi-review" || nameFor(source) !== nameFor(this))
      return;
    const d = (e as CustomEvent<ReviewRefusedDetail>).detail;
    const record = d.id === undefined ? undefined : b.source.get(d.id);
    this.#answer(refusedText(d.kind, d.reason, record));
  };

  #speaking(): boolean {
    const l = this.#binding?.source;

    return !l || speakers.get(l) === this;
  }

  #claim(): void {
    const l = this.#binding?.source;
    const owner = l && speakers.get(l);

    if (l && owner && owner !== this) {
      waiting.add(this);
      this.#region?.remove();
      this.#region = null;
      console.warn("ashiato: a second <ashi-announcer> for the same ledger stays silent. A page has one live region.");

      return;
    }

    if (l) speakers.set(l, this);
    waiting.delete(this);
    this.#syncRegion();
  }

  #release(): void {
    waiting.delete(this);
    const l = this.#binding?.source;

    if (!l || speakers.get(l) !== this) return;
    speakers.delete(l);

    for (const w of waiting) {
      if (w.#binding?.source === l) {
        w.#claim();
        break;
      }
    }
  }

  #syncRegion(): void {
    if (!this.#speaking()) return;

    if (!this.#region) {
      this.#region = document.createElement("div");
      this.#region.className = REGION_CLASS;
      this.#region.setAttribute("aria-atomic", "true");
      this.append(this.#region);
    }

    const assertive = this.getAttribute("politeness") === "assertive";
    this.#region.setAttribute("role", assertive ? "alert" : "status");
    this.#region.setAttribute("aria-live", assertive ? "assertive" : "polite");
  }

  #gap(): number {
    const n = Number(this.getAttribute("min-gap-ms"));

    return Number.isFinite(n) && n >= 0 && this.hasAttribute("min-gap-ms") ? n : DEFAULT_GAP_MS;
  }

  #drain(): void {
    if (this.#busy || !this.#queue.length || !this.#region) return;
    const head = this.#queue[0]!;

    if (head.person !== undefined) {
      const now = performance.now();
      const wait = Math.min(this.#others + QUIET_MS - now, head.person + MAX_WAIT_MS - now);

      if (wait > 0) {
        this.#busy = true;
        this.#timer = setTimeout(() => {
          this.#busy = false;
          this.#drain();
        }, wait);

        return;
      }
    }

    this.#busy = true;
    const { message } = this.#queue.shift()!;
    const region = this.#region;

    const show = () => {
      region.textContent = message;
      this.dispatchEvent(new CustomEvent("ashi-announce", { detail: message, bubbles: true, composed: true }));
    };

    // The same text twice would not be re-read: clear, then set it on the next turn.
    if (region.textContent === message) {
      region.textContent = "";
      setTimeout(show, 20);
    } else {
      show();
    }

    this.#timer = setTimeout(() => {
      this.#busy = false;
      this.#drain();
    }, this.#gap());
  }
}
