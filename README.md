# Ashiato

**Undo and provenance for what an AI agent did on your site.**

Ashiato (足跡, "footprints") records every change an agent makes, with who made it and how to take it back. The person sees the changes marked in place on your page, reviews them in one panel, and undoes any of them. When an action can't be undone, Ashiato holds it as "waiting for you" and points the person to your own confirm step.

> **Status: 0.1.0. Usable, and still moving.** The core API is frozen ([docs/API.md](docs/API.md)). The elements, their tokens and the WebMCP bridge may still change in minor versions. Some things were deleted for now (see [Deleted and unfinished](#deleted-and-unfinished)).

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

They are plain web components with no framework. They work in React 19 and Vue 3 as ordinary tags ([snippets](site/examples.md#react-and-vue)).

## Install

```sh
npm i @ashiato/core @ashiato/elements @ashiato/webmcp
```

To try the demos instead, from a clone:

```sh
git clone https://github.com/bricoding/ashiato && cd ashiato
pnpm install
pnpm --dir examples/crm dev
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
connect(ledger, { text: { mark: "Added by agent" } });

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

For an action that can't be undone, register the tool with `risk: "irreversible"` and no `revert`. The ledger holds it as `pending`, and the agent is told not to report it as done. Your site then runs its own confirm step. Ashiato does not provide one. `examples/mcp-server` shows one way to build it; the other examples stop at "Waiting for you".

## Try it

- Demo: a small CRM on the docs site, <https://bricoding.github.io/ashiato/>. It has a simulated agent, so you need no real one, and its follow-up email stops at "Waiting for you".
- Video: [a 30-second walkthrough](https://bricoding.github.io/ashiato/demo.webm), silent and captioned.
- Locally: `pnpm install`, then `pnpm --dir examples/crm dev`.

## Theming

The elements read only `--ashi-*` CSS custom properties (a light and a dark set ship), expose their states through `:state()` and style their insides through documented `::part()` names. Agent changes are shown by shape and text (a stripe, a badge, the words "Added by agent"), never by colour alone, so a brand colour change doesn't hide them. The tokens, states and parts are listed in [`packages/elements/ashiato.manifest.json`](https://github.com/bricoding/ashiato/blob/main/packages/elements/ashiato.manifest.json).

**Make it yours.** The defaults are a neutral starting point, not a look to keep: a white page, green for agent changes, amber for "check this" and a dark review panel. Set the `--ashi-*` tokens to your site's colours, font and radius, and use the states and parts for anything more. The [crm example](https://github.com/bricoding/ashiato/blob/main/examples/crm/index.html) overrides nearly every token for a dark, branded look. Keep the stripe, the badge and its words, so changes stay visible after your colours change.

## For AI coding agents

Each package ships short skills for coding agents: how to record changes, theme the elements and wrap WebMCP tools without breaking the rules above. They are plain markdown, so any agent can read them. To point yours at them, add this line to your project's `AGENTS.md` or `CLAUDE.md`:

```md
When working with `@ashiato/*`, read the matching skill in `node_modules/@ashiato/*/skillex/public/` first.
```

For an easier agent experience, follow the install steps for [Skillex](https://github.com/atheory-ai/skillex) and use its MCP server: it gives your agent only the skills that apply to the file it's working on. Skillex reads skills from your dependencies only when a rule in `skillex.json` names the folder with your `package.json` as its `DependencyBoundary` (`skillex init` leaves it empty):

```json
{ "Scope": "**", "DependencyBoundary": "." }
```

Then run `skillex refresh` after installing or updating Ashiato.

## Deleted and unfinished

Version 2 narrowed Ashiato to undo and provenance. These were on hold and were deleted from `main` on 2026-12-11. The tag `archive/on-hold-2026-12-11` keeps them.

- **A confirm step.** `ashi-confirm` and the passkey ceremony are gone. Other products own approval and payment consent, so your site or platform builds that step. The ledger's `challenge` and `confirm` stay, so agents still can't confirm. `examples/mcp-server` shows a small confirm page the site builds itself.
- **`ashi-presence`.** The "agent is working" line is gone. The review panel's heading says the same.
- **Undo after the session.** `@ashiato/history` (stored runs, receipts) is gone. Undo works during the run, until the order is placed.
- **Screen-reader test infrastructure.** `@ashiato/verify-sr` (a fake reader, Guidepup, NVDA in CI) and the token report are gone.

Still unfinished: the record shapes in [docs/PROTOCOL.md](docs/PROTOCOL.md) are internal and may change without notice.

## What's in the repo

| Package | What it is | Published |
| --- | --- | --- |
| [`@ashiato/core`](packages/core) | The ledger, change records and risk policy. No DOM, no dependencies. | Yes |
| [`@ashiato/elements`](packages/elements) | `ashi-mark`, `ashi-review`, `ashi-announcer`, `connect()`, tokens. | Yes |
| [`@ashiato/webmcp`](packages/webmcp) | The WebMCP bridge: every tool call writes a record. | Yes |
| [`@ashiato/mcp-app`](packages/mcp-app) | The review panel inside an agent's chat, as an MCP App. | No |
| [`@ashiato/remote`](packages/remote) | A server-side ledger the page reads. | No |
| [`@ashiato/verify`](packages/verify) | Playwright checks. | No |

Examples: [`examples/crm`](examples/crm) (the flagship and the hosted demo: a small CRM with a simulated agent; the order stops at "Waiting for you"), [`examples/grocery`](examples/grocery) (the undo story only: one run, Undo, Undo all), [`examples/mcp-server`](examples/mcp-server) (a sample MCP server that shows the panel in a chat, with a confirm page the site builds itself), [`examples/shopify`](examples/shopify) (a Shopify theme extension, not deployed). React and Vue snippets are in [Examples](site/examples.md). Specs: [docs/SPEC.md](docs/SPEC.md) (reasons, and the v2 change in its Version 2 section), [docs/API.md](docs/API.md) (the frozen core API).

## Development

Needs Node 24 (see `.nvmrc`) and pnpm. Run `pnpm install`, then `pnpm test`. Setup, commands and the rules for changes are in [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
