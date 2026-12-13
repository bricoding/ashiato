/**
 * Types only, no runtime: the `ashi-*` tags for Vue 3's template checker. Needs `vue`; a project without
 * React can load it with `skipLibCheck: false`.
 *
 * Load it for types only: `"compilerOptions": { "types": ["@ashiato/elements/jsx/vue"] }`, or write
 * `import type {} from "@ashiato/elements/jsx/vue";` once. Also set `compilerOptions.isCustomElement`
 * for `ashi-*` in the Vue plugin. Events are `@ashi-review-refused`, `@ashi-announce`.
 */
import type { HTMLAttributes } from "vue";
import type {
  AshiAnnouncerAttributes,
  AshiEvents,
  AshiMarkAttributes,
  AshiReviewAttributes,
  On,
} from "./jsx-shared.js";

export type * from "./jsx-shared.js";

/** "ashi-review-refused" → "AshiReviewRefused": how Vue's template checker names an `@ashi-review-refused` listener (`onAshiReviewRefused`). */
type Pascal<S extends string> = S extends `${infer H}-${infer T}` ? `${Capitalize<H>}${Pascal<T>}` : Capitalize<S>;

/** A native custom element as Vue's template checker sees one: attributes as props, events as `on<Pascal>` listeners. */
type VueTag<A, E extends keyof AshiEvents = never> = new () => HTMLElement & {
  $props: A & HTMLAttributes & { [K in E as `on${Pascal<K>}`]?: On<K> };
};

declare module "vue" {
  // Vue's template checker looks unknown tags up as components, so the tags go in GlobalComponents.
  // At runtime they stay native elements: the Vue plugin's `isCustomElement` keeps Vue from resolving them.
  interface GlobalComponents {
    "ashi-mark": VueTag<AshiMarkAttributes>;
    "ashi-review": VueTag<AshiReviewAttributes, "ashi-review-refused" | "ashi-review-goto" | "ashi-review-fold">;
    "ashi-announcer": VueTag<AshiAnnouncerAttributes, "ashi-announce">;
  }
}
