---
name: repo-rules
description: "Commands, checks and forbidden commands for working in the Ashiato repository. Use before running tests, formatting, building tokens or finishing any change."
topics: [commands, verification, formatting]
tags: [ashiato, repo]
---

# Repo rules

Read `CLAUDE.md` and the `ashiato-contract` skill before writing or reviewing code, styles or tests.

## Commands

- `pnpm install`
- `pnpm test`: every package's tests (Vitest in Node and in Chromium browser mode, plus Playwright). It skips on-hold work.
- `pnpm -r typecheck`
- `pnpm lint`: Oxlint with the anti-slop rules in `tools/oxlint/anti-slop/`. What is left after `format:fix` needs a real code change.
- `pnpm build:tokens` after any token, state or part change (commit the output). `pnpm build:tokens --check` fails on drift.
- `pnpm check:packages`: builds the three published packages, runs publint, attw, `npm pack --dry-run` and the install smoke test.
- `pnpm skillex:check`: validates the skill test files.
- `pnpm --dir site build`: the docs site, with Storybook.

## Before you finish

1. Run `pnpm format:fix <files you changed>`. It formats and applies every lint autofix. Never fix formatting or blank-line spacing by hand. Pass the paths you changed.
2. Run `pnpm lint` and `pnpm -r typecheck`.
3. Run the tests for the packages you touched, then `pnpm test` if the change crosses packages.
4. For UI work, check it in the running app, not only in Storybook or tests.
5. Say what you ran and what it printed. If you did not run a check, say "not verified".

## Never run locally

- `@guidepup/setup` and `test:sr`: they change system accessibility and security settings. Real NVDA runs only in CI. The local screen-reader check is `pnpm --dir packages/verify-sr test:harness`.

## Scope

- Touch only what the task needs. Report nearby problems instead of fixing them silently.
- Any change to the `@ashiato/core` API follows `docs/API.md`, and updates `docs/SPEC.md` and the contract skill in the same change.
- Ports are set per run through env vars (for example `ASHIATO_GROCERY_PORT`, `ASHIATO_CRM_PORT`), so worktrees can test in parallel.
