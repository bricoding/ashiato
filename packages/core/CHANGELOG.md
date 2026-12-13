# @ashiato/core

## 0.1.1

### Patch Changes

- 28fc8cc: Skills: say that `wrapTool` registers its action (so don't call `ledger.register` for it), what a tool's `execute` gets and can return, when to give `wrapTool` both type parameters (with a remove-item example), and how a removed item shows (in `ashi-review`, not as a mark).

## 0.1.0

### Minor Changes

- First public release. The repository's first commit was also called 0.1.0; these changes came after it, before anything reached npm:
  - Undo goes in order per target. `revert` and `revertAll` refuse to undo a change while a later change to the same `target.id` still stands (a later applied record, or a confirm that landed later), so an undo never puts back a stale `before`. An undo and any other write to its target no longer overlap: `record()` throws and a confirm or second undo is refused as busy until it finishes. Undoing a `creates` action still cascades over its later edits. No API shape changed; code that undid the older of two changes first now gets `ok: false` and should undo the newer one first. A confirmed record now stores `confirmedAfterSeq` (the highest `seq` at its confirm), so `import()` keeps that order: a change made after a confirm stays undoable after a reload or a server restart.
  - Shipped skills cover what the agent trial got wrong: building the site's confirm step (run what was approved, a click is not proof, handle `failed`, one held order at a time), irreversible tools that freeze `after`, carrying a run across full page loads, marks in re-rendered lists, the bridge's `intent` option, teardown with `abort()`, a fixed `set_quantity` example, and theming notes.
  - Skill fixes from the second agent trial. The confirm step passes the approved `after` and `record.id` to the charge (change a `placeOrder()` that reads the live cart), signs a server-issued challenge tied to the record, and refuses a second order while one is `confirming` too. The webmcp example type-checks under strict TypeScript; abort the register signal on `pagehide` only when the page isn't kept in the back/forward cache; say what `export()` carries and to save the site's own state. Theming: dark values go under `data-theme` or `prefers-color-scheme`, `ashi-mark` keeps the page's text colour on the washes, and `--ashi-surface`, `--ashi-text` and `--ashi-border` describe the page but no element paints them (token descriptions corrected).
  - Needs Node 22 or later (`engines`).
