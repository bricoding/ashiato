# Examples and Storybook

## The hosted demo

<a href="/ashiato/demo/" target="_self">Open the demo</a>. It is a small CRM of characters from public-domain books (Sherlock Holmes, Count Dracula, Alice and friends) and a simulated agent, so you need no real agent, no WebMCP flag and no server.

A 30-second silent recording of the demo is on the [home page](/). Press Run the agent. It is asked to tidy the pipeline before Monday's review and follow up with anyone who went quiet. It moves three stale deals, merges two duplicate contacts, changes an amount, adds a note, reassigns a deal from a guess, and writes a follow-up email to 12 contacts. You will see:

- each change marked in place ("Moved by agent");
- the review panel beside the table, with Undo for each change and Undo all, and the guessed owner flagged for a look;
- the With/Without Ashiato switch: without it the same agent changes the same data and the email goes out at once;
- the email stopping at "Waiting for you". A real CRM sends the person to its own confirm step. The demo has none, so nothing is ever sent.

The video is recorded from the demo itself (`pnpm --dir examples/crm record` writes `site/public/demo.webm`), so it can't drift from the page. The CRM shows the panel as a side column; the Shopify example docks it in a corner. Each site places it where it fits.

## Run the examples locally

Every example runs the same grocery story: a scripted agent reorders groceries through the same WebMCP tools, one substitution is flagged for a look, and the order waits for the person.

- **Grocery** (`examples/grocery`): `pnpm --dir examples/grocery dev`, then [localhost:5173](http://localhost:5173/). The grocery story with the passkey confirm step that the hosted demo leaves out. Creating a passkey needs the one-time code the dev server prints.
- **MCP server** (`examples/mcp-server`): `pnpm --dir examples/mcp-server start`. The chat demo: a server-side ledger per person, the review panel inside a chat as an MCP App, and a confirm page. It is on hold, see [Without a page](/without-a-page).
- **Shopify** (`examples/shopify`): the integration reference, a theme extension. It is not deployed.
- **React 19** (`examples/react`): `pnpm --dir examples/react dev`, then [localhost:4186](http://localhost:4186/). The cart as React state, `ashi-*` as plain JSX tags.
- **Vue 3** (`examples/vue`): `pnpm --dir examples/vue dev`, then [localhost:4187](http://localhost:4187/). The cart as a `reactive` object, `ashi-*` as plain template tags.

The links open the dev servers once they run on your machine, at their default ports. The React and Vue examples reuse the grocery example's tools (`@ashiato/example-grocery/tools`) and its passkey server (`@ashiato/example-grocery/passkey`, a Vite plugin).

## No wrapper components

The `ashi-*` elements are used as plain tags in both frameworks. What each framework needs:

**React 19** supports custom elements natively. Attributes are props; an event is `on` plus its name as written:

```tsx
<ashi-review surface="site" confirm="gate" onashi-review-refused={e => log(e.detail.reason)}></ashi-review>
<ashi-announcer onashi-announce={e => heard.push(e.detail)}></ashi-announcer>
```

**Vue 3** needs one line of compiler config, so it doesn't try to resolve `ashi-*` as components:

```ts
// vite.config.ts
vue({ template: { compilerOptions: { isCustomElement: tag => tag.startsWith("ashi-") } } })
```

```vue
<ashi-announcer @ashi-announce="(e: CustomEvent<string>) => heard.push(e.detail)"></ashi-announcer>
```

**Types.** `@ashiato/elements/jsx` declares the tags, their attributes and events for React's JSX and Vue's template checker. Add it to `compilerOptions.types` in `tsconfig.json`:

```json
{ "compilerOptions": { "types": ["@ashiato/elements/jsx"] } }
```

Or write `import type {} from "@ashiato/elements/jsx";` once. Don't use a plain `import "@ashiato/elements/jsx"`: the export is types only, so it fails at runtime.

## Re-renders

`ashi-mark` draws its badge into light DOM that the framework renders. Both framework examples test that changing a quantity, removing a line and adding it back leaves no console errors and keeps the badge as the mark's last child. Keep one stable element as the mark's child (the examples use a `div`), so the framework only updates inside it.

## Storybook

<a href="/ashiato/storybook/" target="_self">Open the Storybook</a>, built into this site (`pnpm --dir site build` builds it first). To work on it locally:

```bash
pnpm --dir packages/elements storybook        # http://localhost:6006
pnpm --dir packages/elements build-storybook  # static build in packages/elements/storybook-static
```

One story file per element, a story for each custom state in the manifest, both grocery brand themes, light and dark, and a reduced-motion toggle in the toolbar. Every story builds its state from a real `Ledger`.
