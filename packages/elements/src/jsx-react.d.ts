/**
 * Types only, no runtime: the `ashi-*` tags for React 19 JSX. Needs `@types/react`; a project without
 * Vue can load it with `skipLibCheck: false`.
 *
 * Load it for types only: `"compilerOptions": { "types": ["@ashiato/elements/jsx/react"] }`, or write
 * `import type {} from "@ashiato/elements/jsx/react";` once. A plain import fails at runtime: the export
 * has a `types` condition and no JavaScript. Events are `on` plus the event name as written:
 * `onashi-review-refused`, `onashi-announce`.
 */
import type { HTMLAttributes, RefAttributes } from "react";
import type { AshiAnnouncerAttributes, AshiMarkAttributes, AshiReviewAttributes, On } from "./jsx-shared.js";

export type * from "./jsx-shared.js";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "ashi-mark": AshiMarkAttributes & HTMLAttributes<HTMLElement> & RefAttributes<HTMLElement>;
      "ashi-review": AshiReviewAttributes &
        HTMLAttributes<HTMLElement> &
        RefAttributes<HTMLElement> & {
          "onashi-review-refused"?: On<"ashi-review-refused">;
          "onashi-review-goto"?: On<"ashi-review-goto">;
          "onashi-review-fold"?: On<"ashi-review-fold">;
        };
      "ashi-announcer": AshiAnnouncerAttributes &
        HTMLAttributes<HTMLElement> &
        RefAttributes<HTMLElement> & {
          "onashi-announce"?: On<"ashi-announce">;
        };
    }
  }
}
