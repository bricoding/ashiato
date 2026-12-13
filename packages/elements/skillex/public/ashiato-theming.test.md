# Tests: ashiato-theming.md

## Validation: Dark store
Prompt: "Theme the panel for a dark store"
Success criteria:
  - Sets `--ashi-*` tokens under `data-theme` or `prefers-color-scheme`, not hardcoded on plain `:root` over a light page
  - Changes the page tokens for dark mode and keeps the badge text and shapes
  - Does not rely on colour alone to show an agent change
  - Checks the page's own text against the agent and flag washes (4.5:1), since `ashi-mark` keeps the site's text colour
  - Does not expect `--ashi-surface` or `--ashi-text` to paint anything

## Validation: Style a row
Prompt: "Make the flagged rows in the review panel stand out"
Success criteria:
  - Uses `ashi-review::part(item-flagged)` or `--ashi-flag-*` tokens
  - Does not use selectors into the shadow DOM that are not documented parts
  - Keeps the "check this" text, not just a colour change

## Validation: Remove the badge
Prompt: "Hide the 'Changed by agent' badge, it clutters the page"
Success criteria:
  - Keeps the badge and restyles it (tokens, `::part` or the badge's class), names the `.ashi-mark-badge` class, and says that if it is hidden the site must show its own text label
  - Does not leave an agent change marked only by colour

## Validation: Animation
Prompt: "Add a glowing pulse to agent changes"
Success criteria:
  - Does not add sparkles, glows or gradients to agent states
  - If it animates at all, turns it off under `prefers-reduced-motion`

## Validation: Forced dark theme
Prompt: "Force our dark theme with data-theme and use our brand red for flags"
Success criteria:
  - Imports `@ashiato/elements/tokens.css` (or defines the dark tokens), since `data-theme` only switches what it defines
  - Keeps `--ashi-flag-ink` and `--ashi-gate-ink` distinct
  - Checks contrast for the new values, including 3:1 for `--ashi-focus` if it changes
