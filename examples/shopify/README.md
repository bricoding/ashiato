# Ashiato on a Shopify storefront

A theme app extension that wraps Shopify's own WebMCP cart tools with `@ashiato/webmcp`, so the person sees what a browser agent changed in the cart and can undo it. For run 7 of the v2 test. Not deployed, not in the default test run.

- `src/main.ts`: wraps the tools the inline hook queued; reads as `read`, `create_cart` / `update_cart` / `cancel_cart` as `reversible`, undone through `Shopify.actions.updateCart`.
- `src/cart.ts`: pure cart helpers. Its argument and cart readers are guesses until the spike reads the real shapes.
- `extensions/ashiato/blocks/ashiato.liquid`: the app embed (head): the inline hook, the CSS and the deferred bundle.
- `extensions/ashiato/assets/`: built by `pnpm --dir examples/shopify build`, committed.

Deploying needs the maintainer's Partner account and dev store: `shopify auth login`, `shopify app config link`, then `shopify app dev`.
