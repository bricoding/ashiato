/**
 * Types only, no runtime: the `ashi-*` tags for React JSX and Vue templates. The elements are used as
 * plain tags, never wrapped in a framework component.
 *
 * Load it for types only: list it in `tsconfig.json` (`"compilerOptions": { "types": ["@ashiato/elements/jsx"] }`),
 * or write `import type {} from "@ashiato/elements/jsx";` once. A plain `import "@ashiato/elements/jsx"`
 * fails at runtime: the export has a `types` condition and no JavaScript.
 *
 * React 19: events are `on` plus the event name as written: `onashi-review-refused`, `onashi-announce`.
 * Vue 3: also set `compilerOptions.isCustomElement` for `ashi-*` in the Vue plugin. Events are
 * `@ashi-review-refused`, `@ashi-announce`.
 *
 * Each block augments its framework's types only; this file is a declaration file, so a project
 * without one of the frameworks skips that block (`skipLibCheck`).
 */
import type { ReviewRefusedDetail } from "./connect.js";

/** Attributes every `ashi-*` element takes. */
export interface TmCommonAttributes {
  /** Bind to the ledger connected with this name (`connect(ledger, { name })`). */
  ledger?: string;
}

/** `<ashi-mark>`: light DOM around site markup. */
export interface TmMarkAttributes extends TmCommonAttributes {
  /** The record `target.id` this markup shows. */
  target: string;
  /** `"none"`: draw no badge; the site shows its own text label. */
  badge?: "none";
}

/** `<ashi-review>`. */
export interface TmReviewAttributes extends TmCommonAttributes {
  surface?: "site" | "harness";
  /** Site mode: the id of the site's confirm element. */
  confirm?: string;
  /** Harness mode: where the link to the site's confirm step goes. */
  "confirm-href"?: string;
  "heading-level"?: number | string;
  /** `"none"`: read-only, no Undo, Undo all or Keep control (a host that can't act). `"undo"`: no Keep. */
  actions?: "none" | "undo";
  /** Where the person can review and undo on the site; link text from `review.siteLink`. */
  "review-href"?: string;
  /** Adds a fold button: the panel can fold to a one-line bar. Only the person folds or unfolds it. */
  collapsible?: boolean;
  /** With `collapsible`: the panel is folded. The element sets and clears it when the person folds or unfolds. */
  folded?: boolean;
}

/** `<ashi-confirm>`. On hold (SPEC.md D57): defined by the `@ashiato/elements/on-hold` entry, not the main one. */
export interface TmConfirmAttributes extends TmCommonAttributes {
  /** The record id to show. Default: the first undecided irreversible record. */
  record?: string;
  verify?: "passkey" | "ap2";
}

/** `<ashi-presence>`. On hold (SPEC.md D61): defined by the `@ashiato/elements/on-hold` entry, not the main one. */
export interface TmPresenceAttributes extends TmCommonAttributes {
  scope?: string;
}

/** `<ashi-announcer>`. */
export interface TmAnnouncerAttributes extends TmCommonAttributes {
  politeness?: "polite" | "assertive";
  "min-gap-ms"?: number | string;
}

/** Events the tags dispatch, by name. */
export interface TmEvents {
  "ashi-announce": CustomEvent<string>;
  "ashi-review-refused": CustomEvent<ReviewRefusedDetail>;
  "ashi-review-goto": CustomEvent<{ id: string }>;
  "ashi-review-fold": CustomEvent<{ folded: boolean }>;
}

type On<E extends keyof TmEvents> = (event: TmEvents[E]) => void;

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "ashi-mark": TmMarkAttributes & HTMLAttributes<HTMLElement> & RefAttributes<HTMLElement>;
      "ashi-review": TmReviewAttributes &
        HTMLAttributes<HTMLElement> &
        RefAttributes<HTMLElement> & {
          "onashi-review-refused"?: On<"ashi-review-refused">;
          "onashi-review-goto"?: On<"ashi-review-goto">;
          "onashi-review-fold"?: On<"ashi-review-fold">;
        };
      "ashi-confirm": TmConfirmAttributes & HTMLAttributes<HTMLElement> & RefAttributes<HTMLElement>;
      "ashi-presence": TmPresenceAttributes & HTMLAttributes<HTMLElement> & RefAttributes<HTMLElement>;
      "ashi-announcer": TmAnnouncerAttributes &
        HTMLAttributes<HTMLElement> &
        RefAttributes<HTMLElement> & {
          "onashi-announce"?: On<"ashi-announce">;
        };
    }
  }
}

/** "ashi-review-refused" → "TmReviewRefused": how Vue's template checker names an `@ashi-review-refused` listener (`onTmReviewRefused`). */
type Pascal<S extends string> = S extends `${infer H}-${infer T}` ? `${Capitalize<H>}${Pascal<T>}` : Capitalize<S>;

/** A native custom element as Vue's template checker sees one: attributes as props, events as `on<Pascal>` listeners. */
type VueTag<A, E extends keyof TmEvents = never> = new () => HTMLElement & {
  $props: A & import("vue").HTMLAttributes & { [K in E as `on${Pascal<K>}`]?: On<K> };
};

declare module "vue" {
  // Vue's template checker looks unknown tags up as components, so the tags go in GlobalComponents.
  // At runtime they stay native elements: the Vue plugin's `isCustomElement` keeps Vue from resolving them.
  interface GlobalComponents {
    "ashi-mark": VueTag<TmMarkAttributes>;
    "ashi-review": VueTag<TmReviewAttributes, "ashi-review-refused" | "ashi-review-goto" | "ashi-review-fold">;
    "ashi-confirm": VueTag<TmConfirmAttributes>;
    "ashi-presence": VueTag<TmPresenceAttributes>;
    "ashi-announcer": VueTag<TmAnnouncerAttributes, "ashi-announce">;
  }
}
