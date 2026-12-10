# Contributing

Thanks for looking. Ashiato is a small project, and the rules below keep it that way.

## Setup

Needs Node 24 (see `.nvmrc`) and pnpm.

```sh
pnpm install
pnpm --dir packages/elements exec playwright install chromium
```

## Commands

- `pnpm test`: the default tests, in Node and in Chromium.
- `pnpm test:on-hold`: the tests for the on-hold areas. Run them if you touch those areas.
- `pnpm -r typecheck`
- `pnpm lint`
- `pnpm format:fix <files>`: formats the files you changed and applies lint fixes. Run it before you finish, and don't fix formatting by hand.
- `pnpm build:tokens`: after any token, state or part change. Commit the output.
- `pnpm check:packages`: checks that the published packages build and pack correctly.

Never run `@guidepup/setup` or `test:sr` on your own machine. They change system accessibility and security settings. The real screen-reader run happens only in CI.

## Before you change code

Read the contract in [`.claude/skills/ashiato-contract/SKILL.md`](.claude/skills/ashiato-contract/SKILL.md). It lists the ledger rules, how the elements must behave and the theming contract. Code that breaks a rule is a bug even when the tests pass.

- **Ledger changes start with a test.** Write the failing test for the invariant first, then the code.
- **The `@ashiato/core` API is frozen.** A change to it follows [docs/API.md](docs/API.md): it needs agreement first, a major version if it breaks something, and updates to the spec, the contract and `packages/core/test/api.test.ts` in the same change.
- **On-hold areas take fixes, not new features.** They are `ashi-confirm`, `ashi-presence`, `history`, the screen-reader work and the protocol. The list is in the [README](README.md#on-hold).

## Releasing

Only `@ashiato/core`, `@ashiato/elements` and `@ashiato/webmcp` are meant for npm. Everything else is private. Nothing is published yet: the release workflow runs only when started by hand (Actions, Release, Run workflow, on `main`).

1. Any change to a published package needs a changeset: run `pnpm changeset`, pick the packages and the bump, and write one line for the changelog. Commit the file it creates in `.changeset/`.
2. Running the Release workflow with changesets on `main` opens (or updates) a "Version packages" pull request that bumps versions and writes the changelogs.
3. Merging that pull request and running the workflow again publishes to npm. There is no npm token: the workflow uses npm trusted publishing, which also adds provenance.

Setup the owner does once, by hand:

- Claim the `@ashiato` scope (an npm organisation).
- On npmjs.com, add a trusted publisher to each of the three packages: repository `bricoding/ashiato`, workflow `release.yml`. A package has to exist before you can do this, so first run `pnpm version-packages` and commit the result (it uses up the first-public-release changeset and moves the three packages from 0.0.0 to 0.1.0), then publish each once by hand (or use npm's option to set it up for a new package, if it offers one).
- In the GitHub repo settings: turn on private vulnerability reporting, set Pages to deploy from GitHub Actions, and allow Actions to create pull requests (Settings, Actions, General).
- Workflows skip themselves while the repo is private, so nothing runs until the code is in the public repo.
