# Ashiato

A framework-free layer that lets a site show what an AI agent changed, lets the person review and undo it, and holds irreversible actions for a step only the person can complete. Element prefix `ashi-`, tokens `--ashi-*`, packages `@ashiato/*`.

Before writing or reviewing code, styles or tests, read `.claude/skills/ashiato-contract/SKILL.md`. Design: `docs/SPEC.md`. Core API (frozen): `docs/API.md`. Wire shapes: `docs/PROTOCOL.md`.

## Commands

- `pnpm install`, `pnpm test`, `pnpm -r typecheck`, `pnpm lint`
- `pnpm format:fix <files>` on the files you changed. Don't fix formatting by hand.
- `pnpm build:tokens` after a token, state or part change (commit the output).
- `pnpm --dir examples/crm dev` for the demo.
- Never run `@guidepup/setup` or `test:sr` locally: they change system accessibility and security settings.

## Core decisions

1. The ledger is the one source of truth. Components only render it.
2. `read` is logged, `reversible` applies at once and can be undone, `irreversible` is held for the person. Reversible actions never prompt.
3. No `before` means not reversible.
4. Agents can't confirm. The site sets risk, and a call never lowers it.
5. `ashi-mark` is light DOM; the panels use shadow DOM.
6. Theming is `--ashi-*` tokens, `:state()` and `::part()`. Provenance is shown by form, not colour alone.
7. One live region, `ashi-announcer`, quiet during a run.
8. Adapters stay thin. The core depends on none of them.
9. The harness panel never confirms.
10. Elements find their ledger through `connect()`. No global.
11. `@ashiato/core` API changes follow `docs/API.md`, and update the spec and the contract skill in the same change.
