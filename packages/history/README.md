> **On hold (SPEC.md, Version 2: D60/D62).** This package is kept and still works, but it is not part of the default test run or the launch path: undo now runs during the run, and reopening a run later is on hold. `pnpm test:on-hold` runs its tests.

# @ashiato/history

Undo after the session (D48, D49 in `docs/SPEC.md`). The person comes back a week later and asks "what did my agent do last Tuesday, and can I still undo it?". This package keeps the records in a store the site owns, opens one run again in a fresh `Ledger`, and writes a receipt for email.

Spec check (step A, 2026-11-26): this package uses no outside protocol. Its one outside fact is that mail scanners and link previews fetch links in email, which is why a receipt carries no undo or confirm link (below).

## The parts

```ts
import { keepHistory, memoryStore, openBatch, receipt } from "@ashiato/history";

const store = memoryStore();            // the site writes its own HistoryStore for real storage

// The person's live ledger, on the site's server:
const ledger = new Ledger({ verify });
setup(ledger);                          // the site's register() calls, shared by every ledger it makes
keepHistory(ledger, store, { person }); // every change, written in full

// Later, maybe after a restart:
const old = await openBatch(store, batchId, setup, { person, verify });
// null if the run is unknown or someone else's; otherwise a Ledger for ashi-review or remote()

// Email:
const { text, html } = receipt(records, { href: "https://shop.example/account/history/<batch>" });
```

- **`HistoryStore`** (written by the site): `put(record, person)`, `batch(id)` → `{ id, person, records }`, `list({ person, before?, limit })` → runs newest first, each with its `summary`. Sync or async. Storage, retention and encryption are the site's: records hold `before`, `after` and `refs`, so treat the store like order data. `memoryStore({ now? })` is the reference store, for tests and examples.
- **`keepHistory(ledger, store, { person, onError? })`** writes `ledger.get(id)` on every `change`, one write at a time in event order. This is the one place a full record leaves the ledger, into the site's own store; adapters and surfaces still use `export()`. A failed write goes to `onError`, never into the ledger. Returns `{ stop, flushed }`.
- **`openBatch(store, batchId, setup, { person, ...ledgerOptions })`** makes a fresh `Ledger`, lets `setup(ledger)` register the site's handlers (from code, never from storage), then `import()`s that run. What the person does there is written back. A record a crash left `reverting` or `confirming` comes back `applied` or `failed` ("interrupted"), and the store is told. Pending records past `expiresAt` expire on the first read. Open one ledger per run and reuse it while a page has it open: two ledgers over one run don't share locks. The opened ledger holds only that run: it doesn't see later runs or the person's own edits since, so a site refuses an undo that later changes make wrong with `canRevert` (the grocery tools refuse when the cart line no longer matches the record's `after`), and bounds lateness with `undoForMs`. A history page is `remote(request => openBatch(...))` under its own prefix.
- **`receipt(records, { href, now?, date?, heading?, linkText?, asked?, nothing?, state? })`** → `{ text, html }`. Every non-read record's summary with its state in words ("Undone", "Waiting for you, not done", "Done. Can be undone until 3 December"), grouped by run under "You asked: …", and one link to `href`. Plain text carries everything. The HTML is a heading, one list per run and a link whose text says where it goes; no styles, no images, no colour. `stateWords(record, opts)` is the default wording.
- **`receiptCheck(receipt, records, opts)`** returns failures (`receipt-record`, `receipt-state`, `receipt-one-link`): each non-read record's summary and state words on one line of the text, and exactly one link.
- **`summaryOf(records, now?)`**: a run's counts, as `ledger.summary()` counts its view.

## Rules

- **Agent text never adds a link.** Summaries and intents are escaped in the HTML, so markup in them is text. A plain-text mail client may still turn a URL inside a summary into a link; `receiptCheck` flags any second URL (`receipt-one-link`), and sites should keep URLs out of their `describe` text.
- **An email never carries a one-click undo or confirm.** Mail scanners and link previews fetch links. The one link opens the site's history page, behind the site's sign-in; undo and confirm happen there, with the same ledger rules (locks, cascades, `reversibleUntil`, `canRevert`, the passkey gate).
- Set `expiresAt` on every irreversible action (the examples use 24 hours) and `undoForMs` (or `reversibleUntil`) on reversible ones, so a week-old run can't be confirmed by accident and a late undo has an end the site chose. `import()` invents neither.
- A store keyed by person: `openBatch` opens null for anyone but the run's person, but the site's route still checks sign-in first.
