import type { Batch, ChangeRecord, ReviewSource, Summary } from "@ashiato/core";
import { defaultHumanText } from "./announcer.js";
import { subscribe } from "./connect.js";
import type { HumanDetail, HumanKind, RefusedKind, ReviewRefusedDetail, ReviewText } from "./connect.js";
import { setState } from "./states.js";

const css = String.raw;

const EVENTS = ["change", "batchstart", "batchend"] as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Past its `reversibleUntil`, an applied record can no longer be undone: the ledger refuses, so it shows as final. */
const pastUndo = (r: ChangeRecord, now: number) => r.reversibleUntil !== undefined && now > r.reversibleUntil;

/** setTimeout's longest delay. */
const MAX_DELAY = 2 ** 31 - 1;

/** The most dots drawn for a step of lookups: the words carry the count. */
const MAX_DOTS = 5;

/** Generic defaults. A site replaces them through `connect(ledger, { review: { … } })`; brand words never live here. */
export const DEFAULT_REVIEW_TEXT: Required<ReviewText> = {
  title: (s, b) => {
    const made = s.applied + s.reverted;
    const waiting = s.pending + s.failed;

    if (b.running) return `${b.actor.name} is working`;

    if (made === 0)
      return waiting
        ? `${b.actor.name} prepared ${plural(waiting, "action", "actions")} for you`
        : `${b.actor.name} didn't change anything`;

    if (s.applied === 0) return s.reverted === 1 ? "You undid the change" : `You undid all ${s.reverted} changes`;

    return `${b.actor.name} made ${plural(made, "change", "changes")}`;
  },
  empty: "Nothing changed yet",
  pinTitle: "Needs you",
  reads: (records) => `Looked around ${plural(records.length, "time", "times")}`,
  pinned: (record) => record.summary,
  reversibleNote: "You can undo any of these.",
  finalNote: "These changes are final.",
  finalItem: "Can't be undone now",
  gateNote: () => "Only you can do this.",
  declinedNote: () => "You declined this.",
  gotoLabel: () => "Review and confirm",
  harnessLink: () => "Confirm on the site",
  siteLink: () => "Review and undo on the site",
};

/** The counts that lead the sub-line and the folded bar: "2 changes, 1 to check". */
function leadLine(s: Summary): string {
  return [
    s.applied && plural(s.applied, "change", "changes"),
    s.flagged && `${s.flagged} to check`,
    s.pending && `${s.pending} waiting for you`,
    s.failed && `${s.failed} didn't go through`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The plain line under the title: "2 changes, 1 to check. You undid 1." Empty when there is nothing to say. */
function subLine(s: Summary): string {
  const lead = leadLine(s);
  // Everything undone: the title says it.
  const undone = s.reverted && s.applied ? `You undid ${s.reverted}.` : "";

  return [lead && `${lead}.`, undone].filter(Boolean).join(" ");
}

// Sizes are logical (they mirror in right-to-left text). Every corner derives from --ashi-radius; the
// state glyphs never read it (circle 50%, diamond and square 0). Font family, size and weight are
// separate declarations: a token inside the `font` shorthand drops the whole declaration when it is invalid.
const CSS = css`
  :host {
    display: block;
    font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 14px;
    line-height: 1.45;
    letter-spacing: normal;
    text-transform: none;
    color: var(--ashi-panel-text, #eee9de);
  }
  :host([hidden]),
  [hidden] {
    display: none !important;
  }
  .panel {
    box-sizing: border-box;
    max-inline-size: min(420px, calc(100vw - 32px));
    max-block-size: 80vh;
    overflow: auto;
    border: 1px solid var(--ashi-panel-border, #263032);
    border-radius: calc(var(--ashi-radius, 6px) + 4px);
    /* The agent stripe is the panel's own top border, so it follows the corners with no dark edge around it. */
    border-block-start: 3px solid var(--ashi-agent-ink, #339c63);
    background: var(--ashi-panel-surface, #0e1314);
    background-clip: padding-box;
  }
  .top {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    background: var(--ashi-panel-surface, #0e1314);
  }
  .head {
    position: relative;
    padding: 12px 14px;
    border-block-end: 1px solid var(--ashi-panel-border, #263032);
    display: grid;
    gap: 4px;
  }
  .intent {
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .title {
    font-size: 16px;
    font-weight: 600;
    margin: 0;
  }
  .title:focus {
    outline: 2px solid var(--ashi-focus, #eee9de);
    outline-offset: 2px;
  }
  .sub {
    margin: 0;
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .pin {
    padding: 8px 14px 10px;
    background: var(--ashi-panel-flag-wash, #1f1d10);
    border-block-end: 1px solid var(--ashi-panel-border, #263032);
    border-inline-start: 4px double var(--ashi-flag-ink, #a8830f);
  }
  .pin-title {
    margin: 0 0 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ashi-flag-ink, #a8830f);
  }
  .pin-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .pin-list > li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }
  .pin-glyph {
    flex: none;
    inline-size: 10px;
    block-size: 10px;
    margin-inline: 2px;
    background: var(--ashi-flag-ink, #a8830f);
    transform: rotate(45deg);
  }
  .pin-glyph.gate {
    inline-size: 12px;
    block-size: 12px;
    margin-inline: 1px;
    background: var(--ashi-gate-ink, #e5645a);
    transform: none;
  }
  .pin-entry {
    flex: 1;
    min-inline-size: 0;
    text-align: start;
    border-color: transparent;
    background: transparent;
  }
  .pin-entry:hover {
    border-color: var(--ashi-panel-muted, #93a3a0);
  }
  .tag {
    flex: none;
    font-size: 12px;
    font-weight: 600;
    padding: 1px 8px;
    border: 1px solid currentColor;
    border-radius: calc(var(--ashi-radius, 6px) - 2px);
    color: var(--ashi-gate-ink, #e5645a);
  }
  .trail-box {
    padding: 8px 14px 10px;
  }
  .trail {
    position: relative;
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
  }
  .trail::before {
    content: "";
    position: absolute;
    inset-block: 12px;
    inset-inline-start: 19px;
    inline-size: 2px;
    background: var(--ashi-trail-ink, #5f7370);
  }
  .trail > li {
    --stripe: 3px;
    position: relative;
    display: grid;
    grid-template-columns: 14px minmax(0, 1fr);
    column-gap: 10px;
    align-items: start;
    padding-block: 8px;
    padding-inline: calc(13px - var(--stripe)) 10px;
    border-inline-start: var(--stripe) solid var(--ashi-agent-ink, #339c63);
    border-start-end-radius: var(--ashi-radius, 6px);
    border-end-end-radius: var(--ashi-radius, 6px);
    background: transparent;
    scroll-margin-block: 120px 56px;
    transition:
      background-color 0.3s,
      border-color 0.3s;
  }
  .trail > li::before {
    content: "";
    grid-column: 1;
    grid-row: 1;
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    inline-size: 14px;
    block-size: 14px;
    margin-block-start: 2px;
    border-radius: 50%;
    background: var(--ashi-agent-ink, #339c63);
  }
  .trail > li:focus {
    outline: 2px solid var(--ashi-focus, #eee9de);
    outline-offset: 2px;
  }
  .trail > li.flagged {
    --stripe: 4px;
    border-inline-start-style: double;
    border-inline-start-color: var(--ashi-flag-ink, #a8830f);
    background: var(--ashi-panel-flag-wash, #1f1d10);
  }
  .trail > li.flagged::before {
    inline-size: 10px;
    block-size: 10px;
    margin: 4px 2px;
    border-radius: 0;
    background: var(--ashi-flag-ink, #a8830f);
    transform: rotate(45deg);
  }
  .trail > li.gate {
    --stripe: 4px;
    border-inline-start-color: var(--ashi-gate-ink, #e5645a);
  }
  .trail > li.gate::before {
    inline-size: 12px;
    block-size: 12px;
    margin: 3px 1px;
    border-radius: 0;
    background: var(--ashi-gate-ink, #e5645a);
  }
  .trail > li.kept {
    border-inline-start-color: var(--ashi-panel-muted, #93a3a0);
  }
  .trail > li.kept::before {
    border: 2px solid var(--ashi-panel-muted, #93a3a0);
    background: var(--ashi-panel-surface, #0e1314);
  }
  .trail > li.reverted {
    border-inline-start-style: dotted;
    border-inline-start-color: var(--ashi-panel-muted, #93a3a0);
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .trail > li.reverted::before {
    border: 2px dotted var(--ashi-panel-muted, #93a3a0);
    background: var(--ashi-panel-surface, #0e1314);
  }
  .trail > li.step,
  .trail > li.working {
    display: flex;
    align-items: center;
    gap: 10px;
    border-inline-start-color: transparent;
    padding-block: 2px;
    color: var(--ashi-panel-muted, #93a3a0);
    font-size: 13px;
  }
  .trail > li.step::before,
  .trail > li.working::before {
    flex: none;
    inline-size: 6px;
    block-size: 6px;
    margin: 0 4px;
    background: var(--ashi-trail-ink, #5f7370);
  }
  .dots {
    display: inline-flex;
    gap: 3px;
    align-items: center;
  }
  .dots > i {
    inline-size: 4px;
    block-size: 4px;
    border-radius: 50%;
    background: var(--ashi-trail-ink, #5f7370);
  }
  .working .dots > i {
    background: var(--ashi-panel-muted, #93a3a0);
  }
  .body {
    grid-column: 2;
    display: grid;
    gap: 2px;
    min-inline-size: 0;
  }
  .what {
    display: block;
    font-weight: 500;
  }
  .lead {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    border: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .diff {
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
    display: flex;
    flex-wrap: wrap;
    gap: 4px 6px;
    align-items: baseline;
  }
  .arrow:dir(rtl) {
    transform: scaleX(-1);
  }
  .reason {
    display: block;
    font-size: 13px;
  }
  .error {
    font-size: 13px;
    font-weight: 600;
    color: var(--ashi-gate-ink, #e5645a);
  }
  .badge {
    justify-self: start;
    font-size: 12px;
    font-weight: 600;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .flagged .badge {
    padding: 1px 8px;
    border: 1px solid currentColor;
    border-radius: calc(var(--ashi-radius, 6px) - 2px);
    color: var(--ashi-flag-ink, #a8830f);
  }
  .gate .badge {
    padding: 1px 8px;
    border: 1px solid currentColor;
    border-radius: calc(var(--ashi-radius, 6px) - 2px);
    color: var(--ashi-gate-ink, #e5645a);
  }
  .actions {
    grid-column: 2;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    margin-block-start: 6px;
  }
  .note {
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  button {
    font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 13px;
    font-weight: 500;
    min-block-size: 36px;
    padding: 5px 12px;
    border-radius: var(--ashi-radius, 6px);
    border: 1px solid var(--ashi-panel-muted, #93a3a0);
    background: transparent;
    color: var(--ashi-panel-text, #eee9de);
    cursor: pointer;
    transition: border-color 0.2s;
  }
  button:hover {
    border-color: var(--ashi-panel-text, #eee9de);
  }
  button:focus-visible,
  a:focus-visible,
  summary:focus-visible {
    outline: 2px solid var(--ashi-focus, #eee9de);
    outline-offset: 2px;
  }
  a {
    color: var(--ashi-gate-ink, #e5645a);
    font-weight: 600;
  }
  a.site {
    color: var(--ashi-panel-text, #eee9de);
  }
  .foot {
    position: sticky;
    inset-block-end: 0;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
    background: var(--ashi-panel-surface, #0e1314);
    border-block-start: 1px solid var(--ashi-panel-border, #263032);
  }
  .fold {
    display: flex;
    align-items: center;
    gap: 8px;
    justify-content: space-between;
    inline-size: 100%;
    min-block-size: 36px;
    text-align: start;
  }
  .fold-text {
    display: none;
  }
  .chevron {
    inline-size: 8px;
    block-size: 8px;
    border-inline-end: 2px solid currentColor;
    border-block-end: 2px solid currentColor;
    transform: rotate(45deg);
    margin-inline: 4px;
  }
  .panel:not(.folded) .fold {
    position: absolute;
    inset-block-start: 6px;
    inset-inline-end: 6px;
    inline-size: auto;
    border-color: transparent;
  }
  .panel:not(.folded) .head {
    padding-inline-end: 52px;
  }
  .panel.folded {
    overflow: visible;
    inline-size: fit-content;
  }
  /* Folded, nothing clips the square .top, so the panel's own rounded ground shows instead. */
  .panel.folded .top {
    background: transparent;
  }
  .panel.folded .fold-text {
    display: block;
  }
  .panel.folded .chevron {
    transform: rotate(-135deg);
  }
  .panel.folded .head {
    padding: 0;
    border-block-end: 0;
  }
  .panel.folded .head > :not(.fold),
  .panel.folded .top > :not(.head),
  .panel.folded > :not(.top) {
    display: none;
  }
  .panel.folded .fold {
    border-color: transparent;
    padding-inline: 14px;
  }
  @media (prefers-reduced-motion: reduce) {
    .trail > li,
    button {
      transition: none;
    }
  }
  @media (max-height: 500px) {
    .panel {
      max-block-size: calc(100vh - 16px);
    }
    .top,
    .foot {
      position: static;
    }
  }
`;

let sheet: CSSStyleSheet | undefined;

const styles = () => {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
  }

  return sheet;
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);

  if (cls) e.className = cls;

  if (text) e.textContent = text;

  return e;
};

/** A `confirm-href` with `{id}` is that row's own link (D50): its record id, if it is a plain id, else no link. Without `{id}` it is used as it is. */
const confirmHref = (template: string | null, id: string): string | null => {
  if (!template || !template.includes("{id}")) return template;

  return /^[\w-]{1,100}$/.test(id) ? template.replace("{id}", id) : null;
};

const show = (e: HTMLElement, on: boolean) => {
  e.hidden = !on;
};

const setText = (e: HTMLElement, text: string) => {
  if (e.textContent !== text) e.textContent = text;
};

const setLabel = (e: HTMLElement, label: string) => {
  if (e.getAttribute("aria-label") !== label) e.setAttribute("aria-label", label);
};

/** Moves `node` before `ref` keeping focus and state where the browser can (`moveBefore`), else inserts it. */
function place(parent: Element, node: Element, ref: Element | null): void {
  if (node.parentNode === parent && node.nextElementSibling === ref) return;
  const move = (parent as Element & { moveBefore?: (n: Node, r: Node | null) => void }).moveBefore;

  if (move && node.isConnected && parent.isConnected) {
    try {
      move.call(parent, node, ref);

      return;
    } catch {
      /* fall through */
    }
  }

  parent.insertBefore(node, ref);
}

interface Item {
  li: HTMLLIElement;
  /** Hidden words read first when the person's own action hands focus to this row: what their action did. */
  lead: HTMLElement;
  what: HTMLElement;
  diff: HTMLElement;
  before: HTMLElement;
  arrow: HTMLElement;
  after: HTMLElement;
  reason: HTMLElement;
  error: HTMLElement;
  badge: HTMLElement;
  note: HTMLElement;
  keep: HTMLButtonElement;
  undo: HTMLButtonElement;
  goto: HTMLButtonElement;
  link: HTMLAnchorElement;
}

/** The reads between two changes: one step, counted in words. */
interface Step {
  li: HTMLLIElement;
  words: HTMLElement;
  dots: HTMLElement;
}

/** One entry in the pinned list: a button that jumps to the record's step. */
interface Pin {
  li: HTMLLIElement;
  glyph: HTMLElement;
  button: HTMLButtonElement;
  tag: HTMLElement;
}

/** What the trail draws, in the order the agent made it. */
type Entry = { kind: "record"; record: ChangeRecord } | { kind: "reads"; reads: ChangeRecord[] };

/**
 * `<ashi-review>`: the batch trail. Every non-read record in the order the agent made it, with the
 * reads between two changes grouped into one counted step, and what needs the person (a flagged change
 * still applied, an irreversible one waiting) pinned at the top. Shadow DOM. Reads only a `ReviewSource`
 * (the bound ledger), renders with keyed updates so focus survives, and never confirms or declines: on
 * the site it hands off to the site's `ashi-confirm`; in the harness it links back to the site.
 *
 * Attributes: `surface` (`site` | `harness`), `confirm` (IDREF of the site's confirm element),
 * `confirm-href` (harness link), `heading-level` (default 2), `ledger`, `actions` (`none`: read-only,
 * no Undo, Undo all or Keep control at all; `undo`: Undo and Undo all but no Keep), `review-href` (a link
 * to where the person can review and undo, with the site's `review.siteLink` text; for a read-only panel
 * in a host that can't act), `collapsible` (adds the fold button) and `folded` (the panel is a one-line
 * bar; set and cleared only by the person's own fold or unfold).
 * Events: `ashi-review-goto` (`{ id }`, bubbling, composed, cancelable) when there is no `confirm` element;
 * `ashi-review-fold` (`{ folded }`, bubbling, composed) when the person folds or unfolds;
 * `ashi-review-refused` (`{ kind, id?, reason }`, bubbling, composed) when the ledger refused or failed the
 * person's undo, keep or Undo all (not for a partial Undo all). The reason also shows in the item's row,
 * or the footer for Undo all, until that item's next successful action or the next batch. ashi-review
 * never speaks: `ashi-announcer` hears the event. An agent's change never folds, opens, scrolls or
 * moves focus in the panel.
 * Method: `refresh()` re-renders with the current options, for site text that reads the site's own
 * state at render time (a brand name in `harnessLink`, say). It never rebinds; calling `connect()`
 * again would reset the binding's active target.
 */
export class TmReview extends HTMLElement {
  static observedAttributes = [
    "surface",
    "confirm",
    "confirm-href",
    "heading-level",
    "ledger",
    "actions",
    "review-href",
    "collapsible",
    "folded",
  ];
  #internals = this.attachInternals();
  #root = this.attachShadow({ mode: "open" });
  #source: ReviewSource | null = null;
  #text: Required<ReviewText> = DEFAULT_REVIEW_TEXT;
  #off: (() => void) | undefined;
  #items = new Map<string, Item>();
  #steps = new Map<string, Step>();
  #pins = new Map<string, Pin>();
  #batchId: string | null = null;
  /** The person's actions in flight here, each with its control and its row id (or "undo-all"), so focus can follow them and only them. */
  #inflight = new Set<{ control: HTMLElement; row: string }>();
  /** The announcer's words for a person's action, so the row that takes focus after it can say the same (run 8 A). */
  #human: (kind: HumanKind, record: ChangeRecord, detail: HumanDetail) => string = defaultHumanText;
  /** The last refusal per record id (or "undo-all"), shown until its next success or the next batch. */
  #errors = new Map<string, string>();
  /** Re-renders when the next applied record's undo time runs out. */
  #expiry: ReturnType<typeof setTimeout> | undefined;

  #panel!: HTMLElement;
  #top!: HTMLElement;
  #header!: HTMLElement;
  #intent!: HTMLElement;
  #title!: HTMLElement;
  #sub!: HTMLElement;
  #fold!: HTMLButtonElement;
  #foldText!: HTMLElement;
  #pin!: HTMLElement;
  #pinTitle!: HTMLElement;
  #pinList!: HTMLUListElement;
  #trailBox!: HTMLElement;
  #trail!: HTMLOListElement;
  #working!: HTMLLIElement;
  #foot!: HTMLElement;
  #footNote!: HTMLElement;
  #footError!: HTMLElement;
  #undoAll!: HTMLButtonElement;
  #siteLink!: HTMLAnchorElement;

  constructor() {
    super();
    this.#root.adoptedStyleSheets = [styles()];
    this.#build();
    this.#root.addEventListener("click", (e) => {
      if ((e.target as Element).closest("[data-act=fold]")) this.#toggleFold();
      else void this.#onClick(e);
    });
  }

  connectedCallback(): void {
    this.#bind();
  }

  disconnectedCallback(): void {
    this.#off?.();
    this.#off = undefined;
    clearTimeout(this.#expiry);
  }

  attributeChangedCallback(name: string, old: string | null, value: string | null): void {
    if (old === value) return;

    if (name === "heading-level") this.#build();

    if (name === "folded" && this.#fold) this.#syncFocusForFold();

    if (!this.isConnected) return;

    if (name === "ledger") this.#bind();
    else this.#render();
  }

  #bind(): void {
    this.#off?.();
    this.#off = subscribe(this, EVENTS, (b) => {
      // Only the ReviewSource surface is kept: ashi-review never calls anything else on the ledger.
      const source: ReviewSource | null = b?.source ?? null;
      this.#source = source;
      this.#text = { ...DEFAULT_REVIEW_TEXT, ...stripUndefined(b?.options.review) };
      this.#human = b?.options.announce?.human ?? defaultHumanText;
      this.#render();
    });
  }

  #level(): number {
    const n = Math.trunc(Number(this.getAttribute("heading-level")));

    return n >= 1 && n <= 6 ? n : 2;
  }

  /** Builds the static frame. Items are kept and re-placed, so rebuilding (heading-level) keeps them. */
  #build(): void {
    const level = this.#level();
    const h = (n: number, cls: string) => el(`h${Math.min(n, 6)}` as "h2", cls);
    this.#panel = el("section", "panel");
    this.#panel.part.add("panel");
    this.#top = el("div", "top");
    this.#header = el("header", "head");
    this.#header.part.add("header");
    this.#intent = el("span", "intent");
    this.#title = h(level, "title");
    this.#title.id = "ashi-review-title";
    this.#title.tabIndex = -1;
    this.#panel.setAttribute("aria-labelledby", this.#title.id);
    this.#sub = el("p", "sub");
    // One button is both the folded bar and the open panel's toggle, so focus is never lost by folding.
    // Its name is fixed (it does not flip to "Fold"); its visible text, when folded, is that same name.
    this.#fold = el("button", "fold");
    this.#fold.type = "button";
    this.#fold.dataset.act = "fold";
    this.#foldText = el("span", "fold-text");
    const chevron = el("span", "chevron");
    chevron.setAttribute("aria-hidden", "true");
    this.#fold.append(this.#foldText, chevron);
    this.#header.append(this.#fold, this.#intent, this.#title, this.#sub);

    this.#pin = el("div", "pin");
    this.#pin.part.add("pin");
    this.#pinTitle = h(level + 1, "pin-title");
    this.#pinList = el("ul", "pin-list");
    this.#pin.append(this.#pinTitle, this.#pinList);
    this.#top.append(this.#header, this.#pin);

    this.#trailBox = el("div", "trail-box");
    this.#trailBox.part.add("group");
    this.#trail = el("ol", "trail");
    this.#trailBox.append(this.#trail);

    // The run still going, said in words. Not a live region, and the dots stand still.
    this.#working = el("li", "working");
    const dots = el("span", "dots");
    dots.setAttribute("aria-hidden", "true");
    dots.append(el("i"), el("i"), el("i"));
    this.#working.append(el("span", "words", "Still working"), dots);

    this.#foot = el("div", "foot");
    this.#footNote = el("span");
    this.#footError = el("span", "error");
    this.#undoAll = el("button", "", "Undo all");
    this.#undoAll.dataset.act = "undo-all";
    this.#siteLink = el("a", "site");
    this.#siteLink.dataset.act = "site";
    this.#foot.append(this.#footNote, this.#footError, this.#siteLink, this.#undoAll);
    this.#panel.append(this.#top, this.#trailBox, this.#foot);
    this.#root.replaceChildren(this.#panel);
    this.#render();
  }

  /** The person's fold or unfold. Only the person does this: an agent's change never opens or folds the panel. */
  #toggleFold(): void {
    const folded = !this.hasAttribute("folded");
    this.toggleAttribute("folded", folded);
    this.dispatchEvent(new CustomEvent("ashi-review-fold", { detail: { folded }, bubbles: true, composed: true }));
  }

  /** Folding hides what had focus: the fold button, which is always there, takes it. */
  #syncFocusForFold(): void {
    if (this.hasAttribute("folded") && this.#root.activeElement && this.#root.activeElement !== this.#fold)
      this.#fold.focus({ preventScroll: true });
  }

  async #onClick(e: Event): Promise<void> {
    const target = (e.target as Element).closest<HTMLElement>("[data-act]");
    const source = this.#source;

    if (!target || !source || target.tagName === "A") return;
    const { act, id } = target.dataset;

    if (act === "goto" && id) return this.#goto(id);

    if (act === "pin" && id) return this.#jump(id);

    const kind: RefusedKind | null =
      act === "undo" && id ? "revert" : act === "keep" && id ? "keep" : act === "undo-all" ? "revert-all" : null;

    if (!kind) return;
    const key = id ?? "undo-all";
    const action = { control: target, row: key };
    this.#inflight.add(action);
    let res: { ok: true } | { ok: false; reason: string; reverted?: number };

    try {
      res =
        kind === "revert"
          ? await source.revert(id!)
          : kind === "keep"
            ? await source.keep(id!)
            : await source.revertAll();
    } catch (e) {
      res = { ok: false, reason: e instanceof Error ? e.message : String(e) };
    } finally {
      this.#inflight.delete(action);
    }

    // A partial Undo all already has its human event, which says what stayed; show it, don't report it.
    const partial = !res.ok && kind === "revert-all" && (res.reverted ?? 0) > 0;

    if (res.ok) this.#errors.delete(key);
    else
      this.#errors.set(
        key,
        (partial
          ? "Undid some, then stopped"
          : { revert: "Couldn't undo", keep: "Couldn't keep", "revert-all": "Couldn't undo all" }[kind]) +
          `: ${res.reason}`,
      );
    this.#render();

    if (!res.ok && !partial) {
      const detail: ReviewRefusedDetail =
        kind === "revert-all" ? { kind, reason: res.reason } : { kind, id: id!, reason: res.reason };

      this.dispatchEvent(new CustomEvent("ashi-review-refused", { detail, bubbles: true, composed: true }));
    }
  }

  /** Re-renders with the current options, for site text that reads the site's own state at render time. */
  refresh(): void {
    this.#render();
  }

  /** Hands off to the site's confirm step. Never confirms or declines. */
  #goto(id: string): void {
    const ref = this.getAttribute("confirm");
    const root = this.getRootNode() as Document | ShadowRoot;
    const target = ref ? (root.getElementById?.(ref) ?? document.getElementById(ref)) : null;

    if (target) {
      (target as HTMLElement).focus();

      return;
    }

    this.dispatchEvent(
      new CustomEvent("ashi-review-goto", { detail: { id }, bubbles: true, composed: true, cancelable: true }),
    );
  }

  /**
   * A pinned entry was activated: scroll that record's step into view inside the panel and focus its
   * row. The person pressed it, so this is the one place focus and scroll move on their own account.
   * The entry itself does nothing to the ledger.
   */
  #jump(id: string): void {
    const li = this.#items.get(id)?.li;

    if (!li) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sticky = getComputedStyle(this.#top).position === "sticky" ? this.#top.getBoundingClientRect().height : 0;
    const at = li.getBoundingClientRect().top - this.#panel.getBoundingClientRect().top;
    this.#panel.scrollTo({ top: this.#panel.scrollTop + at - sticky - 8, behavior: calm ? "auto" : "smooth" });
    li.focus({ preventScroll: true });
  }

  #newItem(id: string): Item {
    const li = el("li", "item");
    li.dataset.id = id;
    li.tabIndex = -1;
    li.part.add("item");
    const lead = el("span", "lead");
    // Said once, when focus lands here from the person's action, then cleared so later reads of the row don't repeat it.
    li.addEventListener("focusout", (e) => {
      if (e.target === li) setText(lead, "");
    });
    const body = el("div", "body");
    const what = el("bdi", "what");
    const diff = el("div", "diff");
    const before = el("bdi", "before");
    before.part.add("before");
    const arrow = el("span", "arrow", "→");
    arrow.setAttribute("aria-hidden", "true");
    const after = el("bdi", "after");
    after.part.add("after");
    diff.append(before, arrow, after);
    const reason = el("bdi", "reason");
    const error = el("div", "error");
    const badge = el("span", "badge");
    body.append(what, diff, reason, error, badge);
    const actions = el("div", "actions");
    actions.part.add("action");
    const note = el("span", "note");
    const keep = el("button", "", "Keep");
    keep.dataset.act = "keep";
    keep.dataset.id = id;
    const undo = el("button", "", "Undo");
    undo.dataset.act = "undo";
    undo.dataset.id = id;
    const goto = el("button");
    goto.dataset.act = "goto";
    goto.dataset.id = id;
    const link = el("a");
    actions.append(note, keep, undo, goto, link);
    li.append(lead, body, actions);

    return { li, lead, what, diff, before, arrow, after, reason, error, badge, note, keep, undo, goto, link };
  }

  #newStep(): Step {
    const li = el("li", "step");
    li.part.add("reads");
    const dots = el("span", "dots");
    dots.setAttribute("aria-hidden", "true");
    const words = el("bdi", "words");
    li.append(words, dots);

    return { li, words, dots };
  }

  #newPin(id: string): Pin {
    const li = el("li");
    const glyph = el("span", "pin-glyph");
    glyph.part.add("pin-glyph");
    glyph.setAttribute("aria-hidden", "true");
    // The button's name is its visible text, so the label people see is the label they can speak.
    const button = el("button", "pin-entry");
    button.type = "button";
    button.dataset.act = "pin";
    button.dataset.id = id;
    const tag = el("span", "tag");
    li.append(glyph, button, tag);

    return { li, glyph, button, tag };
  }

  /** The trail's entries: records in `seq` order, the reads between two of them (or before the first, or after the last) as one. */
  #entries(all: readonly ChangeRecord[]): Entry[] {
    const out: Entry[] = [];

    for (const r of all) {
      const last = out.at(-1);

      if (r.risk !== "read") out.push({ kind: "record", record: r });
      else if (last?.kind === "reads") last.reads.push(r);
      else out.push({ kind: "reads", reads: [r] });
    }

    return out;
  }

  #render(): void {
    const source = this.#source;
    const t = this.#text;
    const batch: Batch | null = source?.batch ?? null;
    setState(this.#internals, this, "running", !!batch?.running);

    // What has focus now, so a person action that hides it can hand focus to its row.
    let active = this.#root.activeElement as HTMLElement | null;
    let activeRow = active?.closest<HTMLElement>("li[data-id]");
    // Going read-only (or undo-only) removes Undo, Keep and Undo all (or Keep): hand their focus on first, to the row or the title.
    const act = active?.dataset.act;
    const losing = act === "keep" ? this.#noKeep() : (act === "undo" || act === "undo-all") && this.#readOnly();

    if (active && losing) {
      if (act !== "undo-all" && activeRow) activeRow.focus({ preventScroll: true });
      else this.#title.focus({ preventScroll: true });

      active = this.#root.activeElement as HTMLElement | null;
      activeRow = active?.closest<HTMLElement>("li[data-id]");
    }

    clearTimeout(this.#expiry);

    if (!source || !batch) {
      setState(this.#internals, this, "has-flagged", false);

      for (const it of this.#items.values()) it.li.remove();

      for (const st of this.#steps.values()) st.li.remove();

      for (const p of this.#pins.values()) p.li.remove();
      this.#items.clear();
      this.#steps.clear();
      this.#pins.clear();
      this.#batchId = null;
      setText(this.#title, t.empty);
      show(this.#intent, false);
      show(this.#sub, false);
      this.#renderFold(null, null);

      for (const x of [this.#pin, this.#trailBox, this.#foot]) show(x, false);

      return;
    }

    if (batch.id !== this.#batchId) {
      this.#batchId = batch.id;
      this.#errors.clear();
    }

    const all = source.current();
    const records = all.filter((r) => r.risk !== "read");
    const s: Summary = source.summary();

    const isFlagged = (r: ChangeRecord) =>
      r.risk === "reversible" && !!r.flag && !r.reviewed && (r.status === "applied" || r.status === "reverting");

    const bySeq = (a: ChangeRecord, b: ChangeRecord) => a.seq - b.seq;
    const flagged = records.filter(isFlagged);

    // What needs the person: irreversible records waiting on them first, then flagged ones, each in the order the agent made them.
    const waiting = records.filter(
      (r) => r.risk === "irreversible" && (r.status === "pending" || r.status === "failed"),
    );

    const pinned = [...waiting.sort(bySeq), ...flagged.sort(bySeq)];
    setState(this.#internals, this, "has-flagged", flagged.length > 0);

    setText(this.#intent, batch.intent ?? "");
    show(this.#intent, !!batch.intent);
    setText(this.#title, t.title(s, batch));
    const sub = subLine(s);
    setText(this.#sub, sub);
    show(this.#sub, !!sub);
    this.#renderFold(batch, s);

    const now = Date.now();
    // Rows that share a summary would read the same, controls included: number them in the order the agent made them.
    const count = new Map<string, number>();

    for (const r of records) count.set(r.summary, (count.get(r.summary) ?? 0) + 1);
    const nth = new Map<string, number>();

    const names = new Map(
      records.map((r) => {
        if (count.get(r.summary)! < 2) return [r.id, r.summary];
        const n = (nth.get(r.summary) ?? 0) + 1;
        nth.set(r.summary, n);

        return [r.id, `${r.summary} (${n})`];
      }),
    );

    // The trail, in order. Each node is kept and moved (never rebuilt), so focus survives an agent's change.
    const seen = new Set<string>();
    const seenSteps = new Set<string>();
    let ref: Element | null = this.#trail.firstElementChild;

    const put = (node: HTMLElement) => {
      if (node !== ref) place(this.#trail, node, ref);
      ref = node.nextElementSibling;
    };

    for (const entry of this.#entries(all)) {
      if (entry.kind === "record") {
        const r = entry.record;
        seen.add(r.id);
        let it = this.#items.get(r.id);

        if (!it) {
          it = this.#newItem(r.id);
          this.#items.set(r.id, it);
        }

        this.#update(it, r, names.get(r.id)!, s, isFlagged(r), now, records);
        put(it.li);
      } else {
        const key = entry.reads[0]!.id;
        seenSteps.add(key);
        let st = this.#steps.get(key);

        if (!st) {
          st = this.#newStep();
          this.#steps.set(key, st);
        }

        setText(st.words, t.reads(entry.reads));
        const dots = Math.min(entry.reads.length, MAX_DOTS);

        if (st.dots.childElementCount !== dots) st.dots.replaceChildren(...Array.from({ length: dots }, () => el("i")));
        put(st.li);
      }
    }

    if (batch.running) put(this.#working);
    else if (this.#working.isConnected) this.#working.remove();

    for (const [id, it] of this.#items)
      if (!seen.has(id)) {
        it.li.remove();
        this.#items.delete(id);
      }

    for (const [key, st] of this.#steps)
      if (!seenSteps.has(key)) {
        st.li.remove();
        this.#steps.delete(key);
      }

    show(this.#trailBox, this.#trail.childElementCount > 0);
    this.#renderPins(pinned);

    // Only records the ledger would still undo count: past reversibleUntil they are final.
    const live = records.filter((r) => r.status === "applied" && r.batch === batch.id);
    // What revertAll will undo: newest first, up to the first record past its time (where it stops).
    const stop = [...live].reverse().findIndex((r) => pastUndo(r, now));
    const canUndo = stop === -1 ? live.length : stop;
    const undoable = !batch.running && canUndo > 0;
    const next = Math.min(...live.map((r) => r.reversibleUntil ?? Infinity).filter((t) => t >= now));

    if (Number.isFinite(next)) this.#expiry = setTimeout(() => this.#render(), Math.min(next - now + 1, MAX_DELAY));
    const readOnly = this.#readOnly();

    // Read-only: no Undo all in the tree at all, not even hidden.
    if (readOnly && this.#undoAll.isConnected) this.#undoAll.remove();
    else if (!readOnly && !this.#undoAll.isConnected) this.#foot.append(this.#undoAll);
    const href = this.getAttribute("review-href");

    if (href) {
      if (this.#siteLink.getAttribute("href") !== href) this.#siteLink.setAttribute("href", href);
      setText(this.#siteLink, t.siteLink(s));
    }

    show(this.#siteLink, !!href);
    show(this.#foot, undoable || !!href);
    setText(this.#footNote, s.final ? t.finalNote : t.reversibleNote);
    // Read-only can't undo here: the site link (review-href) is the way, so no "you can undo" note.
    show(this.#footNote, undoable && !readOnly);
    // One change has its own Undo: Undo all would be the same control twice.
    show(this.#undoAll, undoable && !s.final && canUndo > 1);
    setText(this.#footError, this.#errors.get("undo-all") ?? "");
    show(this.#footError, this.#errors.has("undo-all"));
    setLabel(this.#undoAll, `Undo all ${plural(canUndo, "change", "changes")}`);

    this.#restoreFocus(active, activeRow);
  }

  /** The pinned list: one entry per record that needs the person, drawn in order. */
  #renderPins(pinned: readonly ChangeRecord[]): void {
    const seen = new Set<string>();
    let ref: Element | null = this.#pinList.firstElementChild;

    for (const r of pinned) {
      seen.add(r.id);
      let p = this.#pins.get(r.id);

      if (!p) {
        p = this.#newPin(r.id);
        this.#pins.set(r.id, p);
      }

      const gate = r.risk === "irreversible";
      const text = this.#text.pinned(r);
      setText(p.button, text);
      p.glyph.classList.toggle("gate", gate);
      p.glyph.part.toggle("pin-gate", gate);
      // Said in words beside the entry, outside the button, so the button's name stays exactly its text.
      setText(p.tag, gate ? (r.status === "failed" ? "Didn't go through" : "Waiting for you") : "");
      show(p.tag, gate);

      if (p.li !== ref) place(this.#pinList, p.li, ref);
      ref = p.li.nextElementSibling;
    }

    for (const [id, p] of this.#pins)
      if (!seen.has(id)) {
        p.li.remove();
        this.#pins.delete(id);
      }

    setText(this.#pinTitle, this.#text.pinTitle);
    show(this.#pin, pinned.length > 0);
  }

  /** The fold button: a fixed name with the counts, `aria-expanded`, and the folded look. */
  #renderFold(batch: Batch | null, s: Summary | null): void {
    const folded = !!batch && this.hasAttribute("collapsible") && this.hasAttribute("folded");
    this.#panel.classList.toggle("folded", folded);

    if (!batch || !s || !this.hasAttribute("collapsible")) {
      show(this.#fold, false);

      return;
    }

    show(this.#fold, true);
    const lead = leadLine(s);
    const name = `${batch.actor.name}'s changes${lead ? `: ${lead}` : ""}`;
    setText(this.#foldText, name);
    setLabel(this.#fold, name);
    this.#fold.setAttribute("aria-expanded", String(!folded));
  }

  /** If the person's own action hid the focused control, focus its row (or the title). Agent changes never move focus. */
  #restoreFocus(active: HTMLElement | null, activeRow: HTMLElement | null | undefined): void {
    if (!active) return;
    const stillThere = active.isConnected && active.checkVisibility();

    if (stillThere) {
      if (this.#root.activeElement !== active) active.focus({ preventScroll: true }); // moved without moveBefore

      return;
    }

    if (!this.#persons(active, activeRow)) return;

    if (activeRow?.isConnected) {
      this.#say(activeRow, active.dataset.act);
      activeRow.focus({ preventScroll: true });
    } else this.#title.focus({ preventScroll: true });
  }

  /**
   * Moving focus makes VoiceOver with Chrome read the focused row and drop the announcer's polite line
   * that lands at the same moment (run 8 A). So the row starts with that line, read once as part of the move.
   */
  #say(row: HTMLElement, act: string | undefined): void {
    const id = row.dataset.id;
    const kind: HumanKind | null = act === "undo" ? "revert" : act === "keep" ? "keep" : null;
    const record = id ? this.#source?.current().find((r) => r.id === id) : undefined;
    const it = id ? this.#items.get(id) : undefined;

    if (!kind || !record || !it) return;
    const line = this.#human(kind, record, { kind, record });
    setText(it.lead, line);
  }

  /**
   * Whether focus is on something the person's own in-flight action may hide: that action's control,
   * anything in its row, or the Undo all button during an Undo all. Anything else was hidden by
   * another surface or the agent, and focus stays put.
   */
  #persons(active: HTMLElement | null, activeRow: HTMLElement | null | undefined): boolean {
    if (!active) return false;

    for (const a of this.#inflight) {
      if (a.control === active) return true;

      if (a.row === "undo-all" ? active === this.#undoAll : activeRow?.dataset.id === a.row) return true;
    }

    return false;
  }

  /** `actions="none"`: the panel shows what changed but offers no undo or keep (a host that can't act). */
  #readOnly(): boolean {
    return this.getAttribute("actions") === "none";
  }

  /** No Keep control: read-only, or `actions="undo"` (a surface where keep is the site's alone, such as an MCP App). */
  #noKeep(): boolean {
    return this.#readOnly() || this.getAttribute("actions") === "undo";
  }

  #update(
    it: Item,
    r: ChangeRecord,
    name: string,
    s: Summary,
    flagged: boolean,
    now: number,
    records: readonly ChangeRecord[],
  ): void {
    const t = this.#text;
    const harness = this.getAttribute("surface") === "harness";
    const gate = r.risk === "irreversible";

    // The harness gets no go-to-confirm control at all, not even a hidden one.
    if (harness && it.goto.isConnected) it.goto.remove();
    else if (!harness && !it.goto.isConnected) it.link.before(it.goto);
    // Read-only gets no Keep or Undo control at all, not even a hidden one.
    const readOnly = this.#readOnly();
    const noKeep = this.#noKeep();

    if (noKeep && it.keep.isConnected) it.keep.remove();
    else if (!noKeep && !it.keep.isConnected) it.note.after(it.keep);

    if (readOnly && it.undo.isConnected) it.undo.remove();
    else if (!readOnly && !it.undo.isConnected) (it.keep.isConnected ? it.keep : it.note).after(it.undo);
    const final = (s.final && r.batch === this.#batchId) || pastUndo(r, now);
    const cls = gate ? "gate" : r.status === "reverted" ? "reverted" : flagged ? "flagged" : r.reviewed ? "kept" : "";
    const want = cls ? `item ${cls}` : "item";

    if (it.li.className !== want) it.li.className = want;
    it.li.part.toggle("item-flagged", flagged);
    it.li.part.toggle("item-gate", gate);
    // The plain "changed" dot is the only glyph a site may swap per action (`change-<action>`): flagged, gate,
    // kept and undone rows have no such part, so a site's icon can't hide what they say by shape.
    const plain = !cls && (r.status === "applied" || r.status === "reverting");
    const slug = r.action.replace(/[^\w-]/g, "-");
    it.li.part.toggle(`change-${slug}`, plain);
    it.li.dataset.status = r.status;

    setText(it.what, name);
    setText(it.before, r.beforeText ?? "");
    setText(it.after, r.afterText ?? "");
    show(it.before, !!r.beforeText);
    show(it.arrow, !!r.beforeText && !!r.afterText);
    show(it.after, !!r.afterText);
    show(it.diff, !!(r.beforeText || r.afterText));
    // The reason as written: sites write it (a stand-in the store forced, a swap seen in search), so an
    // "Agent:" prefix would put the site's words in the agent's mouth (run 7 R10).
    setText(it.reason, r.flag?.reason ?? "");
    show(it.reason, flagged && !!r.flag);

    // An undo or keep refusal only matters while the record can still be undone or kept.
    if (r.status !== "applied") this.#errors.delete(r.id);
    setText(it.error, this.#errors.get(r.id) ?? "");
    show(it.error, this.#errors.has(r.id));

    // The panel's title names who made the changes, so a plain row doesn't repeat it: state words only.
    const badge = gate
      ? [
          r.status === "pending" || r.status === "failed" ? "Needs you. Can't be undone." : "Can't be undone.",
          r.batch === this.#batchId ? "" : "From an earlier visit.",
        ]
          .filter(Boolean)
          .join(" ")
      : r.status === "reverted"
        ? "Undone"
        : flagged
          ? "Check this"
          : r.reviewed
            ? "You kept this"
            : "";

    setText(it.badge, badge);
    show(it.badge, !!badge);

    let note = "";
    let keep = false;
    let undo = false;
    let goto = false;
    let link = false;

    if (gate) {
      if (r.status === "pending" || r.status === "failed") {
        note = (r.status === "failed" && r.error ? `It didn't go through: ${r.error}. ` : "") + t.gateNote(r);
        const href = confirmHref(this.getAttribute("confirm-href"), r.id);

        if (harness) link = !!href;
        else goto = true;

        if (link && it.link.getAttribute("href") !== href) it.link.setAttribute("href", href!);
      } else {
        note =
          { confirming: "Checking…", confirmed: "Confirmed.", expired: "This expired before it was confirmed." }[
            r.status as string
          ] ??
          (r.declinedBy === "cascade" ? "Cancelled because you undid a change it needed." : t.declinedNote(r, records));
      }
    } else if (r.status === "applied") {
      if (final) note = t.finalItem;
      else undo = !readOnly;
      keep = flagged && !noKeep;
    } else if (r.status === "reverting") {
      note = "Undoing…";
    }

    setText(it.note, note);
    show(it.note, !!note);
    show(it.keep, keep);
    show(it.undo, undo);
    show(it.goto, goto);
    show(it.link, link);

    if (keep) setLabel(it.keep, `Keep: ${name}`);

    if (undo) setLabel(it.undo, `Undo: ${name}`);

    if (goto) {
      const label = t.gotoLabel(r);
      setText(it.goto, label);
      setLabel(it.goto, `${label}: ${name}`);
    }

    if (link) {
      const label = t.harnessLink(r);
      setText(it.link, label);
      setLabel(it.link, `${label}: ${name}`);
    }
  }
}

function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;
}
