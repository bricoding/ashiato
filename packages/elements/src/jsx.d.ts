/**
 * Types only, no runtime: the `ashi-*` tags for both React 19 JSX and Vue 3 templates, for a project
 * that has both `@types/react` and `vue`. With one of them, load its own entry instead
 * (`@ashiato/elements/jsx/react` or `@ashiato/elements/jsx/vue`): this one needs both, unless
 * `skipLibCheck` is on.
 *
 * Load it for types only: list it in `tsconfig.json` (`"compilerOptions": { "types": ["@ashiato/elements/jsx"] }`),
 * or write `import type {} from "@ashiato/elements/jsx";` once. A plain `import "@ashiato/elements/jsx"`
 * fails at runtime: the export has a `types` condition and no JavaScript.
 */
import type {} from "./jsx-react.js";
import type {} from "./jsx-vue.js";

export type * from "./jsx-shared.js";
