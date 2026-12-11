# Ashiato

**Undo and provenance for what an AI agent did on your site.**

Ashiato (足跡, "footprints") records every change an agent makes, with who made it and how to take it back. The person sees the changes marked in place on your page, reviews them in one panel, and undoes any of them. When an action can't be undone, Ashiato holds it as "waiting for you" and points the person to your own confirm step.

> **Status: 0.1.0. Usable, and still moving.** The core API is frozen ([docs/API.md](docs/API.md)). The elements, their tokens and the WebMCP bridge may still change in minor versions. Several things are on hold (see [On hold](#on-hold)).

## The problem

An agent can fill a cart, swap an item or change a booking while the person is looking elsewhere. Afterwards the person has two things to go on: what the agent says it did, and what they can find on the page. Agents sometimes say "done" when a step failed. Sites rarely mark what changed or offer a way back. Ashiato keeps one record per change, made by your site before the page changes, and draws that record in place.

## Three rules

- **Reversible changes never prompt.** The agent applies them at once and the person can undo them. Asking about everything teaches people to stop reading the questions.
- **No `before` means not reversible.** If your site can't say what the state was before, the change is held for the person instead of applied.
- **Agents can't confirm.** Confirming a held action needs a proof your server accepts. The agent is never given one. Your site sets how risky each action is, and a call can't lower it.

## Three elements

- `<ashi-mark>` marks a changed thing in place ("Added by agent"). It uses light DOM, so it never sits between a label and its control.
- `<ashi-review>` is one panel for a run: what needs the person first, then every change, with Undo for each and Undo all.
- `<ashi-announcer>` is the page's one live region. It says nothing during a run, one summary at the end, then one line per person action.

They are plain web components with no framework. They work in React 19 and Vue 3 as ordinary tags.

## Install

**Not on npm yet.** The packages will be published if people want them: [open an issue](https://github.com/bricoding/ashiato/issues) and say what you'd use them for. Until then, try the demos from a clone:

```sh
git clone https://github.com/bricoding/ashiato && cd ashiato
pnpm install
pnpm --dir examples/crm dev
```

Once they're published, installing will be:

```sh
npm i @ashiato/core @ashiato/elements @ashiato/webmcp
```

## Quick start

A site with a cart and one WebMCP tool. Every call to the tool writes a record, and the person can undo it.

```ts
import { Ledger } from "@ashiato/core";
import { connect } from "@ashiato/elements";
import { webmcp } from "@ashiato/webmcp";

const cart = new Map<string, number>();
const setQty = (sku: string, qty: number) => (qty > 0 ? cart.set(sku, qty) : cart.delete(sku));

const ledger = new Ledger();
connect(ledger, { markText: () => "Added by agent" });

const bridge = webmcp(ledger, { actor: { kind: "agent", name: "Shopping agent", via: "webmcp" } });

const setQuantity = bridge.wrapTool<{ sku: string; qty: number }>(
  {
    name: "set_quantity",
    description: "Set how many of an item are in the cart",
    inputSchema: { type: "object", properties: { sku: { type: "string" }, qty: { type: "integer" } } },
    execute: ({ sku, qty }) => setQty(sku, qty),
  },
  {
    risk: "reversible", // the site decides, never the agent
    describe: ({ sku, qty }) => ({
      target: { id: `line-${sku}`, label: sku },
      before: { sku, qty: cart.get(sku) ?? 0 }, // no `before`, no undo
      summary: `Set ${sku} to ${qty}`,
    }),
    revert: record => {
      const before = record.before as { sku: string; qty: number };
      setQty(before.sku, before.qty);
    },
  },
);

const finish = bridge.finishTool({ name: "review_changes", description: "Call when you are done" });
await bridge.register([setQuantity, finish]);
```

```html
<ashi-mark target="line-eggs">Free-range eggs</ashi-mark>
<ashi-review></ashi-review>
<ashi-announcer></ashi-announcer> <!-- once per page -->
```

For an action that can't be undone, register the tool with `risk: "irreversible"` and no `revert`. The ledger holds it as `pending`, and the agent is told not to report it as done. Your site then runs its own confirm step. Ashiato does not provide one. The grocery example shows one way to build it.

## Try it

- Demo: a small CRM on the docs site, <https://bricoding.github.io/ashiato/>. It has a simulated agent, so you need no real one, and its follow-up email stops at "Waiting for you".
- Video: [a 30-second walkthrough](https://bricoding.github.io/ashiato/demo.webm), silent and captioned.
- Locally: `pnpm install`, then `pnpm --dir examples/grocery dev`.

## Theming

The elements read only `--ashi-*` CSS custom properties (a light and a dark set ship), expose their states through `:state()` and style their insides through documented `::part()` names. Agent changes are shown by shape and text (a stripe, a badge, the words "Added by agent"), never by colour alone, so a brand colour change doesn't hide them. The tokens, states and parts are listed in [`packages/elements/ashiato.manifest.json`](https://github.com/bricoding/ashiato/blob/main/packages/elements/ashiato.manifest.json).

## On hold

These exist in the repo and keep working. They get fixes, not new features.

- **Confirm step.** `ashi-confirm`, with a passkey check, is under `@ashiato/elements/on-hold`. Other products own approval and payment consent, so your site or platform builds that step. The ledger's `challenge` and `confirm` stay, so agents still can't confirm.
- **`ashi-presence`.** The "agent is working" line is under `@ashiato/elements/on-hold`.
- **Undo after the session.** `@ashiato/history` (stored runs, receipts). Undo works during the run, until the order is placed.
- **Screen-reader test infrastructure.** `@ashiato/verify-sr` (a fake reader, Guidepup, NVDA in CI).
- **A published protocol.** The record shapes in [docs/PROTOCOL.md](docs/PROTOCOL.md) are internal and may change without notice.

## What's in the repo

| Package | What it is | Published |
| --- | --- | --- |
| [`@ashiato/core`](packages/core) | The ledger, change records and risk policy. No DOM, no dependencies. | Yes |
| [`@ashiato/elements`](packages/elements) | `ashi-mark`, `ashi-review`, `ashi-announcer`, `connect()`, tokens. | Yes |
| [`@ashiato/webmcp`](packages/webmcp) | The WebMCP bridge: every tool call writes a record. | Yes |
| [`@ashiato/mcp-app`](packages/mcp-app) | The review panel inside an agent's chat, as an MCP App. | No |
| [`@ashiato/remote`](packages/remote) | A server-side ledger the page reads. | No |
| [`@ashiato/history`](packages/history) | Stored runs and receipts (on hold). | No |
| [`@ashiato/verify`](packages/verify), [`@ashiato/verify-sr`](packages/verify-sr) | Playwright and screen-reader checks (verify-sr on hold). | No |

Examples: [`examples/crm`](examples/crm) (the hosted demo: a small CRM with a simulated agent), [`examples/grocery`](examples/grocery) (the reference story, with the passkey confirm step), [`examples/mcp-server`](examples/mcp-server) (a sample MCP server that shows the panel in a chat), [`examples/shopify`](examples/shopify) (a Shopify theme extension, not deployed), and [`examples/react`](examples/react) and [`examples/vue`](examples/vue) (the same story with the elements as plain tags). Specs: [docs/SPEC.md](docs/SPEC.md) (reasons, and the v2 change in its Version 2 section), [docs/API.md](docs/API.md) (the frozen core API).

## Development

Needs Node 24 (see `.nvmrc`) and pnpm. Run `pnpm install`, then `pnpm test`. Setup, commands and the rules for changes are in [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
