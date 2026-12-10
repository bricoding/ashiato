> **On hold (SPEC.md, Version 2: D60/D62).** This package is kept and still works, but it is not part of the default test run: the screen-reader transcript diff, the fake reader and the NVDA run are on hold, and accessibility is covered by the automated checks and one manual VoiceOver pass per release. `pnpm test:on-hold` runs its unit tests.

# @ashiato/verify-sr

The screen-reader transcript diff (WP5b). It runs a scripted agent run under a real screen reader and fails if what the reader says disagrees with the ledger's records:

- **`sr-summary-once`:** the run's one summary is missing, or spoken twice.
- **`sr-silent-during-run`:** something is spoken during the run.
- **`sr-undo-spoken`:** an applied change's `Undo: <summary>` is not spoken when walking `ashi-review`.

`@ashiato/verify` checks what the page declares. This package checks what a reader actually says. See `docs/SPEC.md`, "Accessibility and verification".

## Two halves (D39)

```ts
import { segment, transcriptCheck } from "@ashiato/verify-sr";          // pure, runs anywhere
import { nvdaSpeechTap, runUnderScreenReader } from "@ashiato/verify-sr/run"; // CI only
```

- `transcriptCheck(phrases, records, { start, end, walk?, keys?, summary? })` takes a list of spoken phrases and `export()` records, and returns `{ check, record?, message }[]`. The options are log lengths: when the run started, when it ended, and when the walk began. `keys` are `[from, to)` ranges that a story keypress caused. `summary` is the site's announcement text. `segment(log)` turns a timestamped `PhraseLog` into these options (D43).
- `runUnderScreenReader(page, { reader, speech }, story, opts?)` does the following:
  1. Marks `batchstart`, `batchend` and `ashi-announce` through `exposeFunction`.
  2. Runs `story.run({ page, press })`. A `press` is the story's own key, so its speech isn't chatter.
  3. Waits for `batchend` plus `settleMs`.
  4. Walks `ashi-review` with `reader.press("Tab")`, and `Enter` on a closed group.
  5. Returns `{ log, records, failures }`.

## Scripts

| Script | What | Where |
| --- | --- | --- |
| `pnpm test` | Pure tests of `transcriptCheck`, `normalise` and `segment`, plus the recorded logs in `fixtures/logs/` | Anywhere (root `pnpm test`) |
| `pnpm test:harness` | `runUnderScreenReader` with a **fake** reader, headless: the harness, the grocery story, each fixture variant, and the MCP host (below). Ports 4323 and 4324, plus 4325 (sample MCP server) and 4326 (its fake host) | Anywhere with Chromium. Not a screen-reader result |
| `pnpm test:sr` | `e2e/` under **real NVDA**: the grocery story and the fixture variants. Ports 4321 (fixture) and 4322 (grocery) | CI only (`.github/workflows/screen-reader.yml`) |

**Never run `@guidepup/setup` or `test:sr` on your own machine.** The setup changes system accessibility and security settings (on macOS, the TCC database; that can mean turning off SIP).

Fixture variants (`fixtures/index.html`, one query flag each, never a grocery change):

| Flag | Breaks | Expected |
| --- | --- | --- |
| *(none)* | nothing | `[]` |
| `?unannounced` | no `ashi-announcer` | `sr-summary-once` |
| `?doubled` | a site toast repeats the summary 1.5 s later | `sr-summary-once` |
| `?chatty` | a site live region speaks each change during the run | `sr-silent-during-run` |
| `?unnamed-undo` | ashi-review's Undo buttons are renamed to a bare "Undo" | `sr-undo-spoken` ×2 |

Each phrase log is written to `test-results/**/<name>.phrases.json` and uploaded as a CI artifact, in the shape `{ log, records, expect }`. To commit one as a recorded fixture, copy it to `fixtures/logs/` and list it in `fixtures/logs/index.json`.

## The MCP host (`harness/mcp-host.spec.ts`)

In a chat app the person hears the host's own status line (D52), not the site's announcer. The host draws it in its one live region; no reply is drawn in this test. This test runs the same harness against `examples/mcp-server` and its fake host (`e2e/host/`), with the status line as the summary: `announced` is the line the host drew, `batchstart` and `batchend` are the run's first tool result and the finish tool's result reaching the host, and the walk goes through the panel's `ashi-review`. The panel sits in a sandboxed frame, so a story can give `frame(page)` and the walk runs inside it.

The fake host takes one query flag per broken variant: `?silent` (never speaks the status line), `?doubled` (twice), `?chatty` (on every tool result), `?wrongcount` (draws a wrong count), `?early` (speaks it 100 ms before delivering the finish result: fails `sr-summary-once` and `sr-silent-during-run`), `?steal` (focuses the status line on each result) and `?stealframe` (focuses the panel's frame on each result). The two focus variants speak correctly, so no transcript check fails; the spec itself asserts that the person's focus stays in the host's chat input after every result and that the panel frame never holds it. The spec also lists the panel's buttons and links by name (from the records) and counts live regions, so an extra control or live region fails. With `_meta dropped the panel is read-only and has no Undo; `transcriptCheck` doesn't know that, so it reports `sr-undo-spoken` for each applied record, and the test asserts exactly that.

A speech stamped in the same millisecond as a mark counts as after it (`segment` is unchanged), so a host can pass by clock luck; `?early` leaves a clear 100 ms.

Set ports with `ASHIATO_SR_HARNESS_MCP_PORT` (4325) and `ASHIATO_SR_HARNESS_MCP_HOST_PORT` (4326).

## Guidepup check (2026-11-25, step A)

- **Versions.** `@guidepup/guidepup` 0.40.0 (2026-11-01), `@guidepup/playwright` 0.21.0 (2026-10-25; peers `@playwright/test >=1.62.1`, `@guidepup/guidepup >=0.38.0`), `@guidepup/setup` 0.29.3 (2026-10-14). The first two are pinned exactly here; the workflow pins the setup CLI. Source: `npm view`.
- **`@guidepup/playwright` API.** It exports the fixtures `nvdaTest`, `voiceOverTest`, `orcaTest` and `screenReaderTest`, the `<reader>StartOptions` options (`capture: true | false | "initial"`, default `"initial"`), `withGuidepup(config)` (one worker, not fully parallel, headed) and `navigateToWebContent()`. Orca on Linux is now supported too. [README](https://github.com/guidepup/guidepup-playwright)
- **`guidepup/setup-action` is archived.** Its README says to use the `@guidepup/setup` CLI instead, so the plan's D38 wording is out of date. Guidepup's own NVDA workflow runs `npx @guidepup/setup setup --ci`, then `npx @guidepup/setup install`, on `windows-2022` and `windows-2025`. [setup-action](https://github.com/guidepup/setup-action), [setup CLI](https://github.com/guidepup/setup), [test-nvda.yml](https://github.com/guidepup/guidepup-playwright/blob/main/.github/workflows/test-nvda.yml)
- **NVDA on GitHub-hosted Windows runners works.** Guidepup's NVDA runs are green through 2026-10-25. [run 40227054760](https://github.com/guidepup/guidepup-playwright/actions/runs/40227054760)
- **VoiceOver.** Guidepup's own VoiceOver workflow is green on `macos-15` and `macos-26` through 2026-10-25, using `setup --ci --macos-record`. That suggests the macOS 15 breakage noted in the plan is now worked around, but it hasn't been confirmed for this project. [test-voiceover.yml](https://github.com/guidepup/guidepup-playwright/blob/main/.github/workflows/test-voiceover.yml), [run 40227054817](https://github.com/guidepup/guidepup-playwright/actions/runs/40227054817). **`macos-14` was retired on 2026-11-02**, so the plan's `macos-14` option is gone. [GitHub changelog](https://github.blog/changelog/2026-10-01-github-actions-macos-14-runner-image-retirement)
- **The phrase log and live regions (why `nvdaSpeechTap` exists).** In 0.40, NVDA's `spokenPhraseLog()` only records speech heard while a Guidepup command or `capture()` is in flight, joined into one entry per command (`NVDAClient.enqueueAndTap`). A live region that speaks on its own, which is exactly the summary and the chatter this package checks, would not be logged with a time. So D43's "record the log's length at each event" can't work on `spokenPhraseLog()` alone. Instead, `nvdaSpeechTap()` opens a second client on the same local NVDA relay channel (`127.0.0.1:6837`, channel `guidepup`) and timestamps every `speak` message. It uses Guidepup's internal `NVDAClient` (`lib/windows/NVDA/NVDAClient.js`), which is why the version is pinned. At start, `nvdaSpeechTap()` checks that the installed `@guidepup/guidepup` is exactly `GUIDEPUP_VERSION` (0.40.0) and fails with a clear message otherwise. To upgrade, re-check that file, then bump `GUIDEPUP_VERSION` and `package.json` together; `test/run.test.ts` keeps the two equal. The first CI run (step E) is the real test of whether a second listener on the channel gets the speech.
- **Queued is not the same as spoken.** The tap logs each `speak` message NVDA sends to its synthesiser. If NVDA cuts speech off (a newer phrase, a focus change, Guidepup's own stop-speech before a command), the cut phrase still counts as heard. So a summary interrupted before the end passes `sr-summary-once`. The checks prove what NVDA queued, not what a person heard to the end.
- **Supported fallback.** If the tap stops working (a Guidepup upgrade, or the relay refusing a second client), use only Guidepup's public API: wrap each segment in a full-capture command, `nvda.capture(action, { capture: true })` or `nvda.perform(command, { capture: true })`, one call per segment (before the run, the run, after it, the walk). (0.40's option is `capture: true`; there is no `"all"` value.) Each call returns that segment's speech joined into one string, so the segment boundaries still hold. You lose per-phrase timing and the key windows inside the run, and each call first stops speech.
