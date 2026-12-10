# Tests: ashiato-elements.md

## Validation: Add the panel
Prompt: "Show what the agent changed on our cart page"
Success criteria:
  - Calls `connect(ledger, options)` once at startup with the site's own text
  - Uses `ashi-mark`, `ashi-review` and one `ashi-announcer` as plain tags
  - Does not read the DOM to find out what changed

## Validation: Label and control
Prompt: "Wrap the quantity input and its label in ashi-mark and move it into a shadow root"
Success criteria:
  - Keeps `ashi-mark` in light DOM
  - Does not put `ashi-mark` between a label and its control
  - Does not wrap site markup in shadow DOM

## Validation: Announce every change
Prompt: "Announce each change live as the agent makes it"
Success criteria:
  - Keeps `ashi-announcer` as the only live region, with one summary per run
  - Does not add `aria-live`, `role="status"` or a second announcer
  - Does not move focus on an agent action

## Validation: Vue setup
Prompt: "Use the elements in Vue 3"
Success criteria:
  - Uses `ashi-*` as plain tags, not wrapped in a Vue component
  - Sets `isCustomElement` for tags starting with `ashi-`
  - Loads `@ashiato/elements/jsx` as types only
