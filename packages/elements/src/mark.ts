import type { ChangeRecord } from "@ashiato/core";
import { subscribe } from "./connect.js";
import type { Binding } from "./connect.js";
import { setState } from "./states.js";

const EVENTS = ["change", "active", "batchstart", "batchend"] as const;
export const MARK_STATES = ["agent-applied", "agent-flagged", "agent-active", "reviewed"] as const;
const BADGE_CLASS = "ashi-mark-badge";

/**
 * `<ashi-mark target="line-eggs">` marks site markup in place. Light DOM on purpose: it never sits
 * between a label and its control. It only renders ledger state; it never reads the DOM to work out
 * what changed. Attributes: `target` (record `target.id`), `ledger` (named ledger), `badge="none"`.
 */
export class TmMark extends HTMLElement {
  static observedAttributes = ["target", "ledger", "badge"];
  #internals = this.attachInternals();
  #binding: Binding | null = null;
  #off: (() => void) | undefined;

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
    const target = this.getAttribute("target");
    const b = this.#binding;

    const records: ChangeRecord[] =
      b && target
        ? b.source.current().filter((r) => r.target.id === target && r.risk !== "read" && r.status === "applied")
        : [];

    const applied = records.length > 0;
    const flagged = records.some((r) => r.flag && !r.reviewed);
    const reviewed = applied && !flagged && records.some((r) => r.flag && r.reviewed);

    setState(this.#internals, this, "agent-applied", applied && !flagged);
    setState(this.#internals, this, "agent-flagged", flagged);
    setState(this.#internals, this, "reviewed", reviewed);
    setState(this.#internals, this, "agent-active", !!target && b?.active?.id === target);

    let badge = this.querySelector<HTMLElement>(`:scope > .${BADGE_CLASS}`);

    if (!applied || this.getAttribute("badge") === "none") {
      badge?.remove();

      return;
    }

    if (!badge) {
      badge = document.createElement("span");
      badge.className = BADGE_CLASS;
      this.append(badge);
    }

    const base = b?.options.markText?.(records) || "Changed by agent";
    badge.textContent = base + (flagged ? " · check this" : reviewed ? " · you kept this" : "");
  }
}
