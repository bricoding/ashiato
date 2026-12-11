// On hold (SPEC.md D61): `ashi-presence`, the "agent is working" line, is not in the main entry. It still works and is kept; import
// `@ashiato/elements/on-hold` to use it.
import { subscribe } from "./connect.js";
import type { Binding, PresenceText } from "./connect.js";
import { setState } from "./states.js";

const css = String.raw;

const EVENTS = ["change", "batchstart", "batchend", "active"] as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Generic defaults. A site replaces them through `connect(ledger, { presence: { … } })`. */
export const DEFAULT_PRESENCE_TEXT: Required<PresenceText> = {
  working: (b, active, scope) =>
    `${b.actor.name} is working${scope ? ` in ${scope}` : ""}${active ? ` · ${active.label}` : ""}`,
  finished: (s, b) =>
    `${b.actor.name} finished · ${plural(s.applied, "change", "changes")}${s.flagged ? `, ${s.flagged} to check` : ""}`,
  idle: "No agent here",
};

const CSS = css`
  :host {
    display: inline-flex;
    font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 13px;
    font-weight: 500;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  :host([hidden]) {
    display: none;
  }
  .p {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    border: 1px solid var(--ashi-panel-border, #263032);
    border-radius: calc(var(--ashi-radius, 6px) - 2px);
    background: var(--ashi-panel-surface, #0e1314);
    transition:
      color 0.3s,
      border-color 0.3s;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid var(--ashi-agent-ink, #339c63);
    flex: none;
  }
  .on {
    color: var(--ashi-agent-ink, #339c63);
    border-color: var(--ashi-agent-ink, #339c63);
  }
  .on .dot {
    background: var(--ashi-agent-ink, #339c63);
    animation: ashi-pulse 1.2s ease-in-out infinite;
  }
  @keyframes ashi-pulse {
    50% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .p {
      transition: none;
    }
    .on .dot {
      animation: none;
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

/**
 * `<ashi-presence scope="your cart">`: "Shopping agent is working in your cart · Free-range eggs".
 * Visual only. It is never a live region and never speaks: `ashi-announcer` owns speech. Shadow DOM.
 * Attributes: `scope` (the area the agent works in, site text), `ledger`. State: `active` while a run is going.
 */
export class TmPresence extends HTMLElement {
  static observedAttributes = ["scope", "ledger"];
  #internals = this.attachInternals();
  #root = this.attachShadow({ mode: "open" });
  #binding: Binding | null = null;
  #off: (() => void) | undefined;
  #pill: HTMLSpanElement;
  #label: Text;

  constructor() {
    super();
    this.#root.adoptedStyleSheets = [styles()];
    // `.p` is read by the grocery verification test; keep the class.
    this.#pill = document.createElement("span");
    this.#pill.className = "p";
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.setAttribute("aria-hidden", "true");
    this.#label = document.createTextNode("");
    this.#pill.append(dot, this.#label);
    this.#root.append(this.#pill);
  }

  connectedCallback(): void {
    this.#bind();
  }

  disconnectedCallback(): void {
    this.#off?.();
    this.#off = undefined;
  }

  attributeChangedCallback(name: string): void {
    if (!this.isConnected) return;

    if (name === "ledger") this.#bind();
    else this.#render();
  }

  #bind(): void {
    this.#off?.();
    this.#off = subscribe(this, EVENTS, (b) => {
      this.#binding = b;
      this.#render();
    });
  }

  #render(): void {
    const b = this.#binding;
    // A key that is present but undefined means the default.
    const site = b?.options.presence ?? {};

    const text = {
      working: site.working ?? DEFAULT_PRESENCE_TEXT.working,
      finished: site.finished ?? DEFAULT_PRESENCE_TEXT.finished,
      idle: site.idle ?? DEFAULT_PRESENCE_TEXT.idle,
    };

    const batch = b?.source.batch ?? null;
    const on = !!batch?.running;
    let label = text.idle;

    if (b && batch?.running) label = text.working(batch, b.active, this.getAttribute("scope") ?? "");
    else if (b && batch) label = text.finished(b.source.summary(), batch);

    if (this.#label.data !== label) this.#label.data = label;
    this.#pill.classList.toggle("on", on);
    setState(this.#internals, this, "active", on);
  }
}
