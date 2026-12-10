# Getting started

Ashiato records every change an AI agent makes on your site, shows it in place, and lets the person undo it. You add three packages, one ledger and three tags.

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

## The three rules

- **Reversible changes never prompt.** The agent applies them at once and the person can undo them.
- **No `before` means not reversible.** If your site can't say what the state was before, the change is held for the person instead of applied.
- **Agents can't confirm.** Confirming a held action needs a proof your server accepts. The agent is never given one. Your site sets how risky each action is, and a call can't lower it.

## The three elements

- `<ashi-mark>` marks a changed thing in place ("Added by agent"). It uses light DOM, so it never sits between a label and its control.
- `<ashi-review>` is one panel for a run: what needs the person first, then every change, with Undo for each and Undo all.
- `<ashi-announcer>` is the page's one live region. It says nothing during a run, one summary at the end, then one line per person action.

They are plain web components with no framework. They work in React 19 and Vue 3 as ordinary tags. All text a person reads comes from the options you pass to `connect()`, written by your site, never by the agent.

`ashi-confirm` and `ashi-presence` are on hold. They live under `@ashiato/elements/on-hold` and most sites don't need them.

## Theming

The elements read only `--ashi-*` CSS custom properties, expose their states through `:state()` and style their insides through documented `::part()` names. Agent changes are shown by shape and text, never by colour alone. The tokens, states and parts are listed in the [theming contract](/reference/contract).

## Next

- Try the <a href="/ashiato/demo/" target="_self">demo</a> or read the [examples](/examples).
- Read the [core API](/reference/api).
