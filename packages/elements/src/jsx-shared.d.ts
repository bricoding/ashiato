/**
 * Types only, no runtime, no framework: the `ashi-*` tags' attributes and events. The framework entries
 * (`@ashiato/elements/jsx/react`, `@ashiato/elements/jsx/vue`) build on these.
 */
import type { ReviewRefusedDetail } from "./connect.js";

/** Attributes every `ashi-*` element takes. */
export interface AshiCommonAttributes {
  /** Bind to the ledger connected with this name (`connect(ledger, { name })`). */
  ledger?: string;
}

/** `<ashi-mark>`: light DOM around site markup. */
export interface AshiMarkAttributes extends AshiCommonAttributes {
  /** The record `target.id` this markup shows. */
  target: string;
}

/** `<ashi-review>`. */
export interface AshiReviewAttributes extends AshiCommonAttributes {
  surface?: "site" | "harness";
  /** Harness mode: where the link to the site's confirm step goes (`{id}` is the record's id). */
  "confirm-href"?: string;
  /** `"none"`: read-only, no Undo, Undo all or Keep control (a host that can't act). `"undo"`: no Keep. */
  actions?: "none" | "undo";
  /** Where the person can review and undo on the site; link text from `text.siteLink`. */
  "review-href"?: string;
  /** Adds a fold button: the panel can fold to a one-line bar. Only the person folds or unfolds it. */
  collapsible?: boolean;
  /** With `collapsible`: the panel is folded. The element sets and clears it when the person folds or unfolds. */
  folded?: boolean;
}

/** `<ashi-announcer>`. */
export interface AshiAnnouncerAttributes extends AshiCommonAttributes {
  politeness?: "polite" | "assertive";
  "min-gap-ms"?: number | string;
}

/** Events the tags dispatch, by name. */
export interface AshiEvents {
  "ashi-announce": CustomEvent<string>;
  "ashi-review-refused": CustomEvent<ReviewRefusedDetail>;
  "ashi-review-goto": CustomEvent<{ id: string }>;
  "ashi-review-fold": CustomEvent<{ folded: boolean }>;
}

/** A listener for one of the tags' events. */
export type On<E extends keyof AshiEvents> = (event: AshiEvents[E]) => void;
