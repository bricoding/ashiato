---
name: elements-contract
description: "Rules for changing @ashiato/elements: tokens and build:tokens, the manifest, states and parts, Storybook stories, and the verifyRun checks. Use before editing packages/elements or any ashi-* element, style or story."
topics: [elements, tokens, storybook, verification]
tags: [ashiato, elements, private]
---

# Elements contract (contributors)

Full rules: the contract skill (section 2, 3, 5) and `docs/SPEC.md`. Code that breaks one is a bug, even if tests pass.

## Elements

- Components read the ledger and nothing else. They find it through `connect(source, { name? })` and an optional `ledger="<name>"` attribute. No global. `ashi-review` reads only a `ReviewSource`.
- `ashi-mark` and `ashi-announcer` are light DOM. Never put shadow DOM around site markup, and never sit `ashi-mark` between a label and its control.
- `ashi-mark` marks only `applied` records and draws a text badge by default (`badge="none"` opts out).
- Site-facing text comes from `connect` options, never from the agent.
- Only `ashi-announcer` speaks: no other `aria-live`, `role="status"` or `role="alert"`. It is silent during a run, one summary at `batchend`, then one line per human action. A second announcer for a ledger stays silent and warns.
- Every action control's accessible name includes the item (`Undo: Swapped oat milk for almond milk`). Agent actions never move focus.
- Frameworks get plain tags. Only compiler config and the `@ashiato/elements/jsx` types are allowed.
- `ashi-confirm` and `ashi-presence` are on hold: fixes only, no new features, from `@ashiato/elements/on-hold`. The main entry defines only `ashi-mark`, `ashi-review` and `ashi-announcer`.

## Tokens, manifest, states, parts

- Token source: `tokens/ashiato.tokens.json` (DTCG), dark page values in `tokens/ashiato.dark.tokens.json`. Components read only `--ashi-*`, with a fallback equal to the token's default.
- States and parts live in `contract/elements.json`. Never edit `ashiato.manifest.json` or `dist-tokens/` by hand.
- After any token, state or part change run `pnpm build:tokens` and commit the output. `pnpm build:tokens --check` (and `test-node/contract.test.ts`) fail on drift.
- Adding a token, state or part is a minor version. Renaming or removing one is a major version.
- Provenance is shown by form and text, never colour alone. No sparkles, glows or gradients for agent states. Respect `prefers-reduced-motion`.

## Storybook

- One `stories/<tag>.stories.ts` per element and a story (`parameters: { state }`) for every manifest state.
- Stories reach states through a real `Ledger` (`stories/ledger.ts`), never by setting `data-state-*` or custom states.
- A new state needs its story: `test-node/stories.test.ts` fails without it, and `test/stories.test.ts` renders each labelled story and checks `:state(<name>)`.
- Run: `pnpm --dir packages/elements storybook`.

## verifyRun

Every change to a component or the ledger must keep `@ashiato/verify` green. `verifyRun` replays a scripted run (no model, no network) and returns failures instead of throwing: `label-in-diff`, `state-in-text`, `keyboard`, `announced-once`, `one-live-region`, `focus-kept`, `still-pending`, `page-error`, `focus-on-load`.

- It reads `ledger.export()` to know what changed, never the DOM.
- A new check needs a fixture in `packages/verify/fixtures/` that breaks exactly that rule.
- `examples/grocery/test/verify.spec.ts`, `examples/react` and `examples/vue` run it. Keep all green.
- Never run `@guidepup/setup` or `test:sr` locally. `pnpm --dir packages/verify-sr test:harness` is the local screen-reader check.

## Tests

`pnpm --dir packages/elements test` runs browser-mode tests (`test/`) and Node contract tests (`test-node/`). Write the failing test first.

## Anti-patterns

- Reading the DOM to find out what an agent changed.
- A Confirm button an agent could click.
- Colour as the only signal of an agent change.
- A second live region, or announcing each change during a run.
- Shadow DOM around site markup.
- Serving agents a different UI than people.
- Editing the manifest or compiled tokens by hand.
