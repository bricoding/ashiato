# @ashiato/core

The ledger, change record and risk policy for showing, reviewing and undoing what an AI agent changed on a site. Pure TypeScript with no DOM and no dependencies. Part of [Ashiato](https://github.com/bricoding/ashiato).

Version 0.1.0. The public API is frozen: anything that breaks it needs a major version.

## Install

```sh
npm i @ashiato/core
```

## Example

```ts
import { Ledger } from "@ashiato/core";

const cart = new Map<string, number>();

const ledger = new Ledger();

// The site, not the agent, says how risky each action is.
ledger.register("cart.set", {
  risk: "reversible",
  apply: r => {
    const after = r.after as { sku: string; qty: number };
    cart.set(after.sku, after.qty);
  },
  revert: r => {
    const before = r.before as { sku: string; qty: number };
    cart.set(before.sku, before.qty);
  },
});

// A run is one agent task. Every change is recorded before it touches the page.
ledger.startBatch("Reorder my usual groceries", { kind: "agent", name: "Shopping agent", via: "webmcp" });

const record = await ledger.record({
  action: "cart.set",
  target: { id: "line-eggs", label: "Free-range eggs" },
  before: { sku: "eggs", qty: 0 }, // with no `before`, the change is held for the person
  after: { sku: "eggs", qty: 2 },
  summary: "Set free-range eggs to 2",
});
ledger.endBatch();

record.status; // "applied"
ledger.toAgentText(); // what to tell the agent: what was applied, what is waiting, what not to call done
await ledger.revert(record.id); // the person's undo: { ok: true }
```

## The rules

- `read` is logged only. `reversible` is applied now, with `before` kept, and can be undone. `irreversible` is held as `pending` and never applied by `record()`.
- A reversible change with no `before` becomes irreversible.
- The site sets risk when it calls `register`. A call can raise it, never lower it.
- `confirm(id, proof)` is the only way to `confirmed`. It needs a challenge from `challenge(id)` and a proof the site's `verify` accepts. With no `verify`, nothing confirms, so an agent can't.

## Main names

- `Ledger`: `register`, `startBatch`, `endBatch`, `record`, `revert`, `revertAll`, `keep`, `challenge`, `confirm`, `decline`, `get`, `current`, `summary`, `toAgentText`, `export`, `import`. It also dispatches the events `change`, `batchstart`, `batchend`, `human` and `active`.
- `agentText(summary)` and `statusLine(summary)`: the text for the agent and the status line for the person, from the same counts.
- `effectiveRisk`, `maxRisk`, `isRisk`: the risk policy.
- `redactValues`: the default redaction used by `export()`, which drops `before`, `after` and `refs`.
- Types: `ChangeRecord`, `RecordInput`, `Handler`, `Batch`, `Summary`, `Result`, `ReviewSource` and others.

## More

- [Core API (frozen)](https://github.com/bricoding/ashiato/blob/main/docs/API.md): every export, member and type, and what counts as a breaking change.
- [Spec](https://github.com/bricoding/ashiato/blob/main/docs/SPEC.md): the rules and the reasons.
- [Repository](https://github.com/bricoding/ashiato).

MIT.
