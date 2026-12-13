# @ashiato/elements

## 0.1.1

### Patch Changes

- 28fc8cc: Skills: say that `wrapTool` registers its action (so don't call `ledger.register` for it), what a tool's `execute` gets and can return, when to give `wrapTool` both type parameters (with a remove-item example), and how a removed item shows (in `ashi-review`, not as a mark).
- Updated dependencies [28fc8cc]
  - @ashiato/core@0.1.1

## 0.1.0

### Minor Changes

- First public release. The repository's first commit was also called 0.1.0; these changes came after it, before anything reached npm:
  - Types per framework: `@ashiato/elements/jsx/react` (needs only `@types/react`) and `@ashiato/elements/jsx/vue` (needs only `vue`). A React-only or Vue-only project can now load the tag types with `skipLibCheck: false`. `@ashiato/elements/jsx` still loads both, for projects with both installed.
  - Shipped skills cover what the agent trial got wrong: building the site's confirm step (run what was approved, a click is not proof, handle `failed`, one held order at a time), irreversible tools that freeze `after`, carrying a run across full page loads, marks in re-rendered lists, the bridge's `intent` option, teardown with `abort()`, a fixed `set_quantity` example, and theming notes.
  - Skill fixes from the second agent trial. The confirm step passes the approved `after` and `record.id` to the charge (change a `placeOrder()` that reads the live cart), signs a server-issued challenge tied to the record, and refuses a second order while one is `confirming` too. The webmcp example type-checks under strict TypeScript; abort the register signal on `pagehide` only when the page isn't kept in the back/forward cache; say what `export()` carries and to save the site's own state. Theming: dark values go under `data-theme` or `prefers-color-scheme`, `ashi-mark` keeps the page's text colour on the washes, and `--ashi-surface`, `--ashi-text` and `--ashi-border` describe the page but no element paints them (token descriptions corrected).
  - Needs Node 22 or later (`engines`).

### Patch Changes

- Updated dependencies
  - @ashiato/core@0.1.0
