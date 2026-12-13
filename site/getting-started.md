# Getting started

Ashiato records every change an AI agent makes on your site, shows it in place, and lets the person undo it. You add three packages, one ledger and three tags.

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

- `@ashiato/core` is the ledger, the change records and the risk policy. It has no DOM and no dependencies.
- `@ashiato/elements` is `connect()` and the elements.
- `@ashiato/webmcp` is the WebMCP bridge: every tool call writes a record.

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

## The three rules

- **Reversible changes never prompt.** The agent applies them at once and the person can undo them.
- **No `before` means not reversible.** If your site can't say what the state was before, the change is held for the person instead of applied.
- **Agents can't confirm.** Confirming a held action needs a proof your server accepts. The agent is never given one. Your site sets how risky each action is, and a call can't lower it.

## The three elements

- `<ashi-mark>` marks a changed thing in place ("Added by agent"). It uses light DOM, so it never sits between a label and its control.
- `<ashi-review>` is one panel for a run: what needs the person first, then every change, with Undo for each and Undo all.
- `<ashi-announcer>` is the page's one live region. It says nothing during a run, one summary at the end, then one line per person action.

They are plain web components with no framework. They work in React 19 and Vue 3 as ordinary tags. All text a person reads comes from the options you pass to `connect()`, written by your site, never by the agent.

Ashiato has no confirm element. Your site builds its own confirm step, and `ashi-review` sends the person there.

## Theming

The elements read only `--ashi-*` CSS custom properties, expose their states through `:state()` and style their insides through documented `::part()` names. Agent changes are shown by shape and text, never by colour alone. The tokens, states and parts are listed in the [theming contract](/reference/contract).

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

## Next

- Try the <a href="/ashiato/demo/" target="_self">demo</a> or read the [examples](/examples).
- Read the [core API](/reference/api).
