# @ashiato/elements

Framework-free web components that show what an AI agent changed on your page and let the person review and undo it. Part of [Ashiato](https://github.com/bricoding/ashiato).

Version 0.1.0. Usable and still moving: the elements, tokens, states and parts may change in minor versions. The `Ledger` they read from (`@ashiato/core`) has a frozen API.

## Install

```sh
npm i @ashiato/core @ashiato/elements
```

## Example

```ts
import { Ledger } from "@ashiato/core";
import { connect } from "@ashiato/elements"; // defines ashi-mark, ashi-review and ashi-announcer

const ledger = new Ledger();

connect(ledger, {
  markText: () => "Added by agent",
  announce: {
    batch: (summary, batch) => `${batch.actor.name} made ${summary.applied} changes to your cart.`,
  },
  review: { reversibleNote: "Everything here can be undone until checkout." },
});
```

```html
<ashi-mark target="line-eggs">Free-range eggs</ashi-mark>
<ashi-review></ashi-review>
<ashi-announcer></ashi-announcer> <!-- once per page -->
```

Records come from the ledger. Use [`@ashiato/webmcp`](https://github.com/bricoding/ashiato/tree/main/packages/webmcp) to write them from WebMCP tool calls. A `target` on `ashi-mark` matches a record's `target.id`.

## Elements

- `ashi-mark`: marks a changed thing in place, with a text badge. Light DOM, so it never sits between a label and its control. `badge="none"` turns the badge off if your site draws its own label.
- `ashi-review`: one panel for a run. What needs the person comes first, then every change, with Undo for each and Undo all. It never confirms.
- `ashi-announcer`: the page's one live region. Silent during a run, one summary at the end, then one line per person action. Use one per page.

## Main names

- `connect(ledger, options)`: binds the elements to a ledger and sets the site's text. It returns a function that disconnects. There is no global. A page with more than one ledger passes `{ name }` and sets `ledger="<name>"` on the elements.
- `subscribe(host, events, fn)`: for your own components that listen to the ledger.
- `define()`: defines the elements. It runs when you import the package.

## Theming

The elements read only `--ashi-*` custom properties, set their states through `:state()` and style their insides through `::part()`. Provenance is shown by shape and text, never colour alone.

- `@ashiato/elements/tokens.css`: the default tokens, with a dark set.
- `@ashiato/elements/tokens.json`: the default (light) set as [DTCG](https://www.designtokens.org/) JSON; the dark values are only in `tokens.css`.
- `@ashiato/elements/manifest.json`: every token, state and part. The same file is in the repository as [`ashiato.manifest.json`](https://github.com/bricoding/ashiato/blob/main/packages/elements/ashiato.manifest.json).
- `@ashiato/elements/jsx`: types for React 19 and Vue 3 (types only; add it to `compilerOptions.types`).

The rules for tokens, states and parts are in the [contract](https://github.com/bricoding/ashiato/blob/main/.claude/skills/ashiato-contract/SKILL.md) (section 3).

## On hold

`@ashiato/elements/on-hold` defines `ashi-confirm` and `ashi-presence` as well. They work, but they are on hold: fixes only, no new features. Most sites don't need them. See [On hold](https://github.com/bricoding/ashiato#on-hold).

## More

- [Spec: component APIs](https://github.com/bricoding/ashiato/blob/main/docs/SPEC.md)
- [Repository](https://github.com/bricoding/ashiato)

MIT.
