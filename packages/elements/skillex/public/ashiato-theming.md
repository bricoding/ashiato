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

1. Import `@ashiato/elements/tokens.css`, or define the tokens yourself. The dark set and `data-theme` switching live in `tokens.css`: without it, `data-theme` does nothing.
2. Override tokens on `:root` or an ancestor. Do not target element internals.
   ```css
   :root {
     --ashi-agent-ink: #1a4fd6;
     --ashi-radius: 4px;
   }
   ```
3. For a dark store: the defaults switch under `prefers-color-scheme: dark`. Set `data-theme="light"` or `data-theme="dark"` on the root to force one. Put your own dark values under the same switch, not on plain `:root`:
   ```css
   :root[data-theme="dark"] { --ashi-agent-wash: #14251b; --ashi-flag-wash: #2a1c17; }
   ```
   Change only the page tokens in dark mode (`--ashi-surface`, `--ashi-text`, `--ashi-muted`, `--ashi-border`, `--ashi-agent-wash`, `--ashi-flag-wash`). The `ashi-review` panel is dark in both themes, so leave the `--ashi-panel-*` tokens alone unless your brand needs it.
4. `ashi-mark` sets no text or background colour of its own: a marked row keeps your page's text colour, drawn on `--ashi-agent-wash` or `--ashi-flag-wash`. So a dark wash needs a dark page with light text, and the other way round. `--ashi-surface` and `--ashi-text` are not painted by anything; set them to your page's real colours and check against them.
5. Check contrast for the new values against your real page: 4.5:1 for your text on each wash and for the badge text (`--ashi-on-ink`) on each ink, 3:1 for lines, stripes and `--ashi-focus`.

## Tokens

| Token | Meaning |
| --- | --- |
| `--ashi-agent-ink`, `--ashi-agent-wash` | Changed by an agent |
| `--ashi-flag-ink`, `--ashi-flag-wash` | Needs a look |
| `--ashi-gate-ink` | Irreversible |
| `--ashi-surface`, `--ashi-text`, `--ashi-border` | Your page's background, text and dividers. No element paints them: set them to your page and check the washes against them |
| `--ashi-muted` | Secondary text on the page (`ashi-mark`'s kept tag) |
| `--ashi-panel-surface`, `--ashi-panel-text`, `--ashi-panel-muted`, `--ashi-panel-border` | Ground of the `ashi-review` panel |
| `--ashi-panel-agent-wash`, `--ashi-panel-flag-wash` | Tints inside the panel |
| `--ashi-trail-ink`, `--ashi-on-ink`, `--ashi-focus` | Trail line, text on a filled ink, focus ring |
| `--ashi-radius`, `--ashi-font`, `--ashi-font-mono` | Shape and type |

## States and parts

- `ashi-mark` states: `agent-applied`, `agent-flagged`, `agent-active`, `reviewed`. `ashi-review` states: `has-flagged`, `running`. Select with `ashi-mark:state(agent-flagged)`.
- `ashi-mark` is light DOM and has no parts. Style its badge with `ashi-mark .ashi-mark-badge` (a `span`, the last child). Ashiato's own styles are in `@layer ashiato`, so a plain site rule wins.
- `ashi-review` parts: `panel`, `header`, `group`, `item`, `item-flagged`, `item-gate`, `change-<action>`, `before`, `after`, `action`, `pin`, `pin-glyph`, `pin-gate`, `reads`. Select with `ashi-review::part(item-flagged)`.
- Your own icons: `ashi-review::part(change-crm-move)::before` (a plain change by the action `crm.move`), `ashi-review::part(item-gate)::before` and `ashi-review::part(pin-gate)` (waiting for the person). Keep the words and the "check this" diamond.
- Parts and states are public names. Use only the ones in the manifest.

## Rules

- Provenance is shown by form (stripe, badge shape) and by text ("Changed by agent", "check this"), never by colour alone. Do not remove the badge text, the stripe or the "check this" suffix. There is no attribute to turn the badge off: if you hide it with CSS (`.ashi-mark-badge`) or set `text.mark` to `""`, show a text label yourself.
- Do not add sparkles, glows or gradients to agent states.
- Don't shrink controls below 36px. You may change `--ashi-focus`'s colour, but keep it at 3:1 against both the page and the panel.
- Honour `prefers-reduced-motion`: no pulsing or transitions when it is set.
- Set `--ashi-font` to a real font stack, not an empty value.

## Mistakes to avoid

- Making the agent and flag inks differ only in hue so a colour-blind person cannot tell them apart. Keep their shapes and text.
- Setting `--ashi-flag-ink` and `--ashi-gate-ink` to the same colour: "needs a look" and "can't be undone" must stay distinct.
- Setting `data-state-*` attributes by hand. States come from the ledger.
- Styling shadow internals with selectors that are not a documented `::part()`.
- Changing only `--ashi-surface` for dark mode and leaving the washes light.
- Setting dark washes on plain `:root` while the page itself stays light: your dark text on a dark wash can't be read.
- Expecting `--ashi-font` to load a font. It names one; load the font yourself (`@font-face` or a link).
