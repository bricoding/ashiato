import type { ChangeRecord } from "@ashiato/core";
import { siteText, subscribe } from "./connect.js";
import type { Binding } from "./connect.js";
import { setState } from "./states.js";

const EVENTS = ["change", "active", "batchstart", "batchend"] as const;
export const MARK_STATES = ["agent-applied", "agent-flagged", "agent-active", "reviewed"] as const;
const BADGE_CLASS = "ashi-mark-badge";

/**
 * `<ashi-mark target="line-eggs">` marks site markup in place. Light DOM on purpose: it never sits
 * between a label and its control. It only renders ledger state; it never reads the DOM to work out
 * what changed. Attributes: `target` (record `target.id`), `ledger` (named ledger).
 */
export class AshiMark extends HTMLElement {
  static observedAttributes = ["target", "ledger"];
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

    if (!applied) {
      badge?.remove();

      return;
    }

    const mark = b?.options.text?.mark;
    const action = records[0]!.action;
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- a string or a map keyed by action; instanceof fails on prototype-less maps
    const isString = typeof mark === "string";
    const picked = isString || mark === undefined ? mark : Object.hasOwn(mark, action) ? mark[action] : undefined;
    const base = siteText(picked, b?.source.batch) ?? "Changed by agent";
    const text = [base, flagged ? "check this" : reviewed ? "you kept this" : ""].filter(Boolean).join(" · ");

    if (!text) {
      badge?.remove();

      return;
    }

    if (!badge) {
      badge = document.createElement("span");
      badge.className = BADGE_CLASS;
      this.append(badge);
    }

    badge.textContent = text;
  }
}
