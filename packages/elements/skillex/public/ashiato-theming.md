---
name: ashiato-theming
description: "How to theme the Ashiato elements with --ashi-* tokens, :state() and ::part(), including dark mode. Use when restyling ashi-mark or ashi-review for a brand or a dark store."
topics: [theming, tokens, css, dark-mode]
tags: [ashiato, elements, public]
---

# Theming the Ashiato elements

The elements read only `--ashi-*` custom properties, set states through `:state()` and expose parts through `::part()`. Brands change values, never the shapes or the text; a site may swap two glyphs for its own icons (below).

## Where the defaults are

- `@ashiato/elements/tokens.css`: default tokens, with a dark set.
- `@ashiato/elements/tokens.json`: the default (light) set as DTCG JSON. The dark values are only in `tokens.css`.
- `@ashiato/elements/manifest.json`: every token, state and part. Check it before relying on a name.

## Steps

1. Import `@ashiato/elements/tokens.css`, or define the tokens yourself.
2. Override tokens on `:root` or an ancestor. Do not target element internals.
   ```css
   :root {
     --ashi-agent-ink: #1a4fd6;
     --ashi-radius: 4px;
   }
   ```
3. For a dark store: the defaults switch under `prefers-color-scheme: dark`. Set `data-theme="light"` or `data-theme="dark"` on the root to force one. Change only the page tokens in dark mode (`--ashi-surface`, `--ashi-text`, `--ashi-muted`, `--ashi-border`, `--ashi-agent-wash`, `--ashi-flag-wash`).
4. Check contrast for the new values: 4.5:1 for text, 3:1 for lines and stripes.

## Tokens

| Token | Meaning |
| --- | --- |
| `--ashi-agent-ink`, `--ashi-agent-wash` | Changed by an agent |
| `--ashi-flag-ink`, `--ashi-flag-wash` | Needs a look |
| `--ashi-gate-ink` | Irreversible |
| `--ashi-surface`, `--ashi-text`, `--ashi-muted`, `--ashi-border` | The page's neutrals (`ashi-mark` reads these) |
| `--ashi-panel-surface`, `--ashi-panel-text`, `--ashi-panel-muted`, `--ashi-panel-border` | Ground of the `ashi-review` panel |
| `--ashi-panel-agent-wash`, `--ashi-panel-flag-wash` | Tints inside the panel |
| `--ashi-trail-ink`, `--ashi-on-ink`, `--ashi-focus` | Trail line, text on a filled ink, focus ring |
| `--ashi-radius`, `--ashi-font`, `--ashi-font-mono` | Shape and type |

## States and parts

- `ashi-mark` states: `agent-applied`, `agent-flagged`, `agent-active`, `reviewed`. `ashi-review` states: `has-flagged`, `running`. Select with `ashi-mark:state(agent-flagged)`.
- `ashi-review` parts: `panel`, `header`, `group`, `item`, `item-flagged`, `item-gate`, `change-<action>`, `before`, `after`, `action`, `pin`, `pin-glyph`, `pin-gate`, `reads`. Select with `ashi-review::part(item-flagged)`.
- Your own icons: `ashi-review::part(change-crm-move)::before` (a plain change by the action `crm.move`), `ashi-review::part(item-gate)::before` and `ashi-review::part(pin-gate)` (waiting for the person). Keep the words and the "check this" diamond.
- Parts and states are public names. Use only the ones in the manifest.

## Rules

- Provenance is shown by form (stripe, badge shape) and by text ("Changed by agent", "check this"), never by colour alone. Do not remove the badge text, the stripe or the "check this" suffix. If you set `badge="none"`, show a text label yourself.
- Do not add sparkles, glows or gradients to agent states.
- Keep focus rings visible and controls at least 36px.
- Honour `prefers-reduced-motion`: no pulsing or transitions when it is set.
- Set `--ashi-font` to a real font stack, not an empty value.

## Mistakes to avoid

- Making the agent and flag inks differ only in hue so a colour-blind person cannot tell them apart. Keep their shapes and text.
- Setting `data-state-*` attributes by hand. States come from the ledger.
- Styling shadow internals with selectors that are not a documented `::part()`.
- Changing only `--ashi-surface` for dark mode and leaving the washes light.
