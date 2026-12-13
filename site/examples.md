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

- **CRM** (`examples/crm`): `pnpm --dir examples/crm dev`. The hosted demo above, the flagship example.
- **Grocery** (`examples/grocery`): `pnpm --dir examples/grocery dev`, then [localhost:5173](http://localhost:5173/). One scripted run, then Undo and Undo all. The order stops at "Waiting for you": a real shop sends the person to its own confirm step.
- **MCP server** (`examples/mcp-server`): `pnpm --dir examples/mcp-server start`. The chat demo: a server-side ledger per person, the review panel inside a chat as an MCP App, and a confirm page the site builds itself, with a passkey checked by the server. It is on hold, see [Without a page](/without-a-page).
- **Shopify** (`examples/shopify`): the integration reference, a theme extension. It is not deployed.

The links open the dev servers once they run on your machine, at their default ports.

## React and Vue

The `ashi-*` elements are plain tags in both frameworks, never wrapped in a component of your own. Call `connect()` once at startup, outside the framework.

**React 19** supports custom elements natively. Attributes are props; an event is `on` plus its name as written:

```tsx
// main.tsx
import { connect } from "@ashiato/elements";
import "@ashiato/elements/tokens.css";
connect(ledger); // once, before the first render

// Cart.tsx
{lines.map((l) => (
  <ashi-mark key={l.id} target={`line-${l.id}`}>
    <div>{l.name} x {l.qty}</div>
  </ashi-mark>
))}
<ashi-review surface="site" onashi-review-refused={(e) => log(e.detail.reason)} />
<ashi-announcer />
```

**Vue 3** needs one line of compiler config, so it doesn't try to resolve `ashi-*` as components:

```ts
// vite.config.ts
vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("ashi-") } } })

// main.ts
import { connect } from "@ashiato/elements";
import "@ashiato/elements/tokens.css";
connect(ledger); // once, before mount
```

```vue
<ashi-mark v-for="l in lines" :key="l.id" :target="`line-${l.id}`">
  <div>{{ l.name }} x {{ l.qty }}</div>
</ashi-mark>
<ashi-review surface="site" @ashi-review-refused="(e: CustomEvent) => log(e.detail.reason)" />
<ashi-announcer />
```

**Re-renders.** `ashi-mark` draws its badge into light DOM, after its last child. Keep one stable element (the `div` above) as the mark's child, so the framework only updates inside it and never appends after the badge. A test in `packages/elements` checks that a re-render keeps the badge.

**Types.** `@ashiato/elements/jsx/react` declares the tags, their attributes and events for React's JSX; `@ashiato/elements/jsx/vue` does the same for Vue's template checker. Load the one for your framework: it needs only that framework's types, so it checks with `skipLibCheck: false`. `@ashiato/elements/jsx` loads both, for a project with both installed. Add it to `compilerOptions.types` in `tsconfig.json`:

```json
{ "compilerOptions": { "types": ["@ashiato/elements/jsx/react"] } }
```

Or write `import type {} from "@ashiato/elements/jsx/react";` once. Don't use a plain `import`: the export is types only, so it fails at runtime.

## Storybook

<a href="/ashiato/storybook/" target="_self">Open the Storybook</a>, built into this site (`pnpm --dir site build` builds it first). To work on it locally:

```bash
pnpm --dir packages/elements storybook        # http://localhost:6006
pnpm --dir packages/elements build-storybook  # static build in packages/elements/storybook-static
```

One story file per element, a story for each custom state in the manifest, both grocery brand themes, light and dark, and a reduced-motion toggle in the toolbar. Every story builds its state from a real `Ledger`.
