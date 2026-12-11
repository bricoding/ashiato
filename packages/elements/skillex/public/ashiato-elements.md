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
   import { connect } from "@ashiato/elements";
   const disconnect = connect(ledger, {
     markText: () => "Added by agent",
     announce: { batch: (summary, batch) => `${batch.actor.name} made ${summary.applied} changes.` },
     review: { reversibleNote: "Everything here can be undone until checkout." },
   });
   ```
   There is no global. For more than one ledger pass `{ name }` and set `ledger="<name>"` on the elements.
3. Put the tags in the page.
   ```html
   <ashi-mark target="line-eggs">Free-range eggs</ashi-mark>
   <ashi-review></ashi-review>
   <ashi-announcer></ashi-announcer>
   ```
   `target` matches a record's `target.id`.

## The elements

- `ashi-mark`: marks a changed thing in place, with a text badge. Light DOM. `badge="none"` removes the badge; then your site must show a text label itself.
- `ashi-review`: one panel for a run. What needs the person comes first, then every change, with Undo for each and Undo all. `actions="none"` is read-only; `actions="undo"` drops Keep; `collapsible` folds it to one button; `review-href` adds a link to your own review page.
- `ashi-announcer`: the page's one live region. Silent during a run, one summary at the end, then one line per person action. Every message is also an `ashi-announce` event.

## Rules

- `ashi-mark` stays light DOM so it never sits between a `<label>` and its control. Do not wrap it in shadow DOM or move it between a label and its input.
- All text comes from `connect()` options, written by the site. Never put agent-written text in them.
- One `ashi-announcer` per ledger. A second stays silent and warns. Do not add other `aria-live` regions for agent changes, and do not announce each change during a run.
- Agent actions never move focus.
- `subscribe(host, events, fn)` is for your own components that listen to the ledger. Call `ashi-review`'s `refresh()` when text read at render time changes; do not call `connect()` again. In TypeScript, cast the element to `TmReview` first.
- Your site runs its own confirm step; Ashiato does not provide one. `ashi-review` never confirms.
- A waiting or failed irreversible record gets a "Review and confirm" button. With `confirm="<id>"` on `ashi-review`, it focuses your element with that id (make it focusable). With no such element, it fires `ashi-review-goto` (`{ id }`, bubbles) so you can open your confirm step.

## React 19 and Vue 3

Use the elements as plain tags. Do not wrap them in a framework component.

- Types: add `"types": ["@ashiato/elements/jsx"]` to `compilerOptions`, or write `import type {} from "@ashiato/elements/jsx"`. Types only: a plain `import` fails at runtime.
- React 19: events are `on` plus the event name as written, for example `onashi-announce`.
- Vue 3: in the Vue plugin set `compilerOptions.isCustomElement` to `tag => tag.startsWith("ashi-")`. Events are `@ashi-announce`.
- Keep one stable element as `ashi-mark`'s child so the framework does not append after its badge.
- Call `connect()` once at startup, before the framework renders.

## Mistakes to avoid

- Reading `data-state-*` attributes or the DOM to decide what happened. Read the ledger.
- Two announcers, or a second live region.
- Using `badge="none"` and showing no text label.
- Calling `connect()` on every render.
