---
name: ashiato-elements
description: "How to add the Ashiato elements (ashi-mark, ashi-review, ashi-announcer) to a page with connect(), including the DOM and live-region rules and use in React 19 and Vue 3. Use when showing what an agent changed on a page."
topics: [elements, web-components, accessibility, react, vue]
tags: [ashiato, elements, public]
---

# Using the Ashiato elements

`@ashiato/elements` shows a ledger's records on the page. The elements only read the ledger. They never confirm anything.

## Steps

1. Install `@ashiato/core` and `@ashiato/elements`. Importing the package defines `ashi-mark`, `ashi-review` and `ashi-announcer`.
2. Connect once at startup, with the site's own wording.
   ```ts
   import { Ledger } from "@ashiato/core";
   import { connect } from "@ashiato/elements";

   const ledger = new Ledger(); // `@ashiato/webmcp` writes records onto it from tool calls
   const disconnect = connect(ledger, {
     text: {
       mark: "Added by agent",
       batch: (summary, batch) => `${batch.actor.name} made ${summary.applied} changes.`,
       reversibleNote: "Everything here can be undone until checkout.",
     },
   });
   ```
   There is no global. For more than one ledger pass `{ name }` and set `ledger="<name>"` on the elements. Calling `connect()` again with the same name swaps the source.
   In `text`, a string may contain `{agent}` (the agent's name). A function that returns `undefined` keeps the default; `""` says nothing, except `gotoLabel`, `harnessLink`, `siteLink`, `pinned`, `working` and `title`, which keep their defaults.
   Only `siteLink`, `declinedNote`, `pinned`, `batch` and `human` accept a function.
   `text.mark` can be a map keyed by action (the oldest applied record's), for example `{ "cart.add": "Added by agent" }`. `title` is used only after a run ends with a change still applied.
3. Put the tags in the page.
   ```html
   <ashi-mark target="line-eggs">Free-range eggs</ashi-mark>
   <ashi-review></ashi-review>
   <ashi-announcer></ashi-announcer>
   ```
   `target` matches a record's `target.id`.
   In a list your site re-renders (a cart, a table), render `ashi-mark` inside your own row markup every time, around the thing that changed. It holds no state: a new mark reads the ledger as soon as it is in the page, so throwing rows away and drawing new ones is fine. Don't keep marks in a separate list or patch them in afterwards. A mark updates itself on ledger events, so don't re-render your list on every ledger `change` just for the marks. Without a framework, plain text inside the mark is fine.
   A removed item has no row left, so it has no mark. `ashi-review` lists the removal with Undo, and that is where the person sees it. Undo runs your `revert`, which puts the item back, and your list draws its row again. Don't keep a placeholder row just to hold a mark.

## The elements

- `ashi-mark`: marks a changed thing in place, with a text badge. Light DOM. There is no switch to remove the badge: if you hide it with CSS or set `text.mark` to `""`, your site must show a text label itself. The " · check this" and " · you kept this" suffixes always stay.
- `ashi-review`: one panel for a run. What needs the person comes first, then every change, with Undo for each and Undo all. `actions="none"` is read-only; `actions="undo"` drops Keep; `collapsible` folds it to one button; `review-href` adds a link to your own review page. `ashi-review` also fires `ashi-review-fold` and `ashi-review-refused`; both bubble.
- `ashi-announcer`: the page's one live region. Silent during a run, one summary at the end, then one line per person action. Every message is also an `ashi-announce` event. Its `politeness` attribute is `polite` (default) or `assertive`. It also speaks refused actions.

## Rules

- `ashi-mark` stays light DOM so it never sits between a `<label>` and its control. Do not wrap it in shadow DOM or move it between a label and its input.
- All text comes from `connect()`'s `text` option, written by the site. Never put agent-written text in them.
- One `ashi-announcer` per ledger. A second stays silent and warns. Do not add other `aria-live` regions for agent changes, and do not announce each change during a run.
- Agent actions never move focus.
- `subscribe(host, events, fn)` is for your own components that listen to the ledger. Call `ashi-review`'s `refresh()` when text read at render time changes; do not call `connect()` again. In TypeScript, cast the element to `AshiReview` first.
- Your site runs its own confirm step; Ashiato does not provide one. `ashi-review` never confirms.
- A waiting or failed irreversible record gets a "Review and confirm" button. It fires `ashi-review-goto` (`{ id }`, bubbles, cancelable) so you can take the person to your confirm step.

## React 19 and Vue 3

Use the elements as plain tags. Do not wrap them in a framework component.

- Types: add the entry for your framework to `compilerOptions.types`: `"@ashiato/elements/jsx/react"` or `"@ashiato/elements/jsx/vue"` (or write `import type {} from "@ashiato/elements/jsx/react"`). Each needs only its own framework, so `skipLibCheck` can stay off. `@ashiato/elements/jsx` loads both and needs both installed. Types only: a plain `import` fails at runtime.
- React 19: events are `on` plus the event name as written, for example `onashi-announce`.
- Vue 3: in the Vue plugin set `compilerOptions.isCustomElement` to `tag => tag.startsWith("ashi-")`. Events are `@ashi-announce`.
- Keep one stable element as `ashi-mark`'s child so the framework does not append after its badge.
- Call `connect()` once at startup, before the framework renders: in your entry file before `createRoot(...).render()`, or in a module it imports first.
- Put `ashi-announcer` (and usually `ashi-review`) once at app level, not in a component that can render twice.
- Setting `compilerOptions.types` stops TypeScript loading other `@types/*` packages on its own; if that breaks something, use the `import type {}` line instead.

## Mistakes to avoid

- Reading `data-state-*` attributes or the DOM to decide what happened. Read the ledger.
- Two announcers, or a second live region.
- Hiding the badge with CSS and showing no text label.
- Calling `connect()` on every render.
