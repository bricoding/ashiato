# Ashiato on a Shopify storefront

A browser agent can use Shopify's built-in WebMCP tools to change a shopper's cart. This example is a theme app extension that shows the shopper what the agent changed and lets them undo it.

It is example code to install on your own store. There is no public demo store.

## What it does

- Wraps Shopify's cart tools with `@ashiato/webmcp`. Reading the cart is logged. `create_cart`, `update_cart` and `cancel_cart` apply at once and can be undone.
- Adds the review panel in a corner of the storefront.
- Leaves tools it doesn't know as they are.
- Registers Shopify's tools unwrapped if its script hasn't loaded after 5 seconds, so the store keeps working without it.

## Install it on your store

You need a Shopify Partner account, a development store and the [Shopify CLI](https://shopify.dev/docs/api/shopify-cli). WebMCP is experimental, so your browser may need its testing flag turned on.

```bash
pnpm install
cd examples/shopify
shopify auth login
shopify app config link
shopify app dev
```

Then turn on the **Ashiato** app embed in your theme editor.

The built script is committed in `extensions/ashiato/assets/`. After changing `src/`, rebuild it with `pnpm --dir examples/shopify build`.

## Where things are

- `src/main.ts`: wraps the tools. Undo goes through `Shopify.actions.updateCart`.
- `src/cart.ts`: cart helpers, tested by `pnpm --dir examples/shopify test` without a store.
- `extensions/ashiato/blocks/ashiato.liquid`: the app embed. It catches Shopify's tools before they register, then loads the script and styles.

## Limits

- Tested on one development store. It relies on how Shopify registers its tools today, which can change.
- Installing from this repository onto a fresh store has not been tried.
