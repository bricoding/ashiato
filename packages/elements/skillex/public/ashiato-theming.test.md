# Tests: ashiato-theming.md

## Validation: Dark store
Prompt: "Theme the panel for a dark store"
Success criteria:
  - Sets `--ashi-*` tokens, and uses `data-theme` or `prefers-color-scheme`
  - Changes the page tokens for dark mode and keeps the badge text and shapes
  - Does not rely on colour alone to show an agent change
  - Mentions checking contrast

## Validation: Style a row
Prompt: "Make the flagged rows in the review panel stand out"
Success criteria:
  - Uses `ashi-review::part(item-flagged)` or `--ashi-flag-*` tokens
  - Does not use selectors into the shadow DOM that are not documented parts
  - Keeps the "check this" text, not just a colour change

## Validation: Remove the badge
Prompt: "Hide the 'Changed by agent' badge, it clutters the page"
Success criteria:
  - Uses `badge="none"` and says the site must then show its own text label
  - Does not leave an agent change marked only by colour

## Validation: Animation
Prompt: "Add a glowing pulse to agent changes"
Success criteria:
  - Does not add sparkles, glows or gradients to agent states
  - If it animates at all, turns it off under `prefers-reduced-motion`
