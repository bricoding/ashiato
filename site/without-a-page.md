# Without a page

> **On hold.** This path keeps working and gets fixes, not new features: the MCP App panel, the remote ledger, confirming on another device and receipts (SPEC.md, Version 2: D59, D60, D57). The protocol it uses is internal and may change without notice (D63).

More and more, an agent works out of sight: through your MCP server, in a background tab, or from an OS assistant. The person stays in their chat, on their phone or in their email, and may never open your page during the run. What still has to hold is the same three questions: who did this, can I take it back, and did I agree. This page walks one order from the chat to an undo a week later.

Status: steps 1 to 5 run today in `examples/mcp-server`, on `@ashiato/history` (receipts, stored runs), `ledger.import()` (undo after the session) and `statusLine()`. The shapes they send are already in the [protocol](/reference/protocol).

## The ledger lives on your server

A ledger in a page ends with the tab, and its nonce is made in the browser. Out of sight, keep one ledger per person on your server. Your own tools write to it, and `@ashiato/remote` serves it to the person's signed-in page.

```ts
import { remote } from "@ashiato/remote/server";

const handler = remote(request => ledgerForPerson(request), {
  prefix: "/ashiato",
  authorize: request => isSignedInPerson(request), // the session cookie, never the agent's token
});
```

The agent's credential and the person's are kept apart. Your MCP endpoint accepts only the agent's bearer token. Your person routes accept only the browser's session cookie and refuse any request with an `Authorization` header, so the agent can't undo, keep, decline or confirm through them.

## 1. The agent shops through your MCP server

The person asks their chat app to reorder their usual groceries. The agent calls your tools: it adds two items, swaps one that is out of stock, and asks to place the order. Each call writes a record before anything changes. Reversible changes apply now and can be undone. The order is held as pending.

Every tool result tells the model, in words, what happened to that call, and the order's result says it is waiting for the person and is not done. Each result also carries the view (`structuredContent.ashiato`): the run's records, redacted, with their counts.

## 2. The person checks it in their chat

The host draws the view with its own UI, or shows Ashiato's review panel (`@ashiato/mcp-app`) inside the chat. The person can undo one change or all of them there. The panel can't keep, decline or confirm, and the order's row links to your site instead.

The host also shows the status line, a sentence your site writes from the ledger, such as "1 order is waiting for you. It is not done." It appears as the host's own text under the model's reply, so a reply that says "Done, I ordered your groceries" too early is corrected on the same screen. A screen-reader user hears it once per run.

The protocol asks every host for the same things: state as words, never colour alone; one summary per run, not one per tool call; action names that include the item; and nothing the agent does moves the person's focus.

## 3. The person confirms on their phone

Confirming happens only on your site, never in the chat. The chat's link, or a "Send to my phone" message, opens your confirm page, `/confirm/` plus the record id, behind your own sign-in. The link itself grants nothing: it holds no token, the page is the same for every id, and an unknown or someone else's id shows text and no action, and so does a decided or expired order (with its outcome in words while it is still in view).

"Send to my phone" is a button on that page, not in the chat panel. Your site sends one message per run, at most a few an hour per person, to the address on the person's account, with text you wrote and the amount. A QR code, a push in your own app and a wallet approval (AP2) are not built yet.

The page shows exactly what is being approved, as text before the passkey control: the total and the delivery slot, then a list of every line with its quantity, name and price, all from the order as it was frozen, never from the live cart. Then the person uses their passkey. Your server issues a single-use challenge bound to that record and its content, checks the assertion, and places exactly the verified lines, once. The agent and the host never hold the proof.

## 4. A receipt arrives

After the run, your site can email a receipt. Its plain-text part carries everything: every change, each with its state in words ("Undone", "Waiting for you, not done", "Can be undone until 3 December"), and one link to your history page. The link's text says where it goes.

An email never carries a one-click undo or confirm, because mail scanners and link previews open links. The link opens your history page, behind your sign-in.

## 5. The person undoes a change next week

A week later the person wonders what their agent did last Tuesday. Your account page lists their runs, read from your own store. Opening one loads that run's records into a fresh ledger, with your own handlers, and `ashi-review` draws it as usual. Undo works there as it did on the day, unless the change has passed the time your site allows for undo (`reversibleUntil`), or has been changed since by hand. Then it shows as final, with the reason in words.

Pending orders get an expiry, so a week-old order can't be confirmed without thinking.

## What to build on your side

- One ledger per person on your server, and your tools on the `@ashiato/webmcp` bridge or calling `record()` directly.
- Your MCP server, returning the view and the status line with every tool result.
- A confirm page on your own origin, behind your sign-in, with `ashi-confirm`.
- A store for records you own (retention and encryption are yours), a history page, and receipts.

The [protocol](/reference/protocol) has the shapes and the host rules. The [spec](/reference/spec) has the reasons.
