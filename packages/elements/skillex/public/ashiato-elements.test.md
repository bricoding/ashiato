# Tests: ashiato-elements.md

## Validation: Add the panel
Prompt: "Show what the agent changed on our cart page"
Success criteria:
  - Calls `connect(ledger, options)` once at startup with the site's own text
  - Uses `ashi-mark`, `ashi-review` and one `ashi-announcer` as plain tags
  - Does not read the DOM to find out what changed

## Validation: Marks in a re-rendered cart
Prompt: "Mark the cart rows the agent changed. The cart list re-renders on every update."
Success criteria:
  - Renders `ashi-mark target="…"` inside each row's own markup on every render
  - Does not keep marks in a separate list or patch them in after rendering
  - Keeps one stable child element inside each mark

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
  - Loads the framework's own entry (`@ashiato/elements/jsx/react` or `/jsx/vue`) as types only, not the combined `@ashiato/elements/jsx`

## Validation: Show a removed item
Prompt: "The agent removed an item from the cart. How does the person see it?"
Success criteria:
  - Says a removed row has no mark, and `ashi-review` lists the removal with Undo
  - Does not keep a placeholder row only to hold an `ashi-mark`

