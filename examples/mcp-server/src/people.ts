// One ledger per person (D33): their cart, their passkeys, their agent tools on the @ashiato/webmcp
// bridge (which starts a run on the first call and ends it after `idleMs` or the finish tool, D42).
// Every change is kept in full in the site's history store (D49), so the person can come back later.
import { Ledger } from "@ashiato/core";
import type { LedgerOptions } from "@ashiato/core";
import { declineOrderOnUndo } from "@ashiato/example-grocery/order-guard";
import { groceryTools } from "@ashiato/example-grocery/tools";
import { keepHistory } from "@ashiato/history";
import type { HistoryStore } from "@ashiato/history";
import { webmcp } from "@ashiato/webmcp";
import type { WrappedTool } from "@ashiato/webmcp";
import { newPasskeys, verifyAssertion } from "./passkey.ts";
import type { Passkeys, Site } from "./passkey.ts";
import { newCart } from "./store.ts";
import type { Cart } from "./store.ts";

export interface PersonConfig {
  id: string;
  name: string;
  /** The MCP client's bearer token for this person: `/mcp` only. */
  mcpToken: string;
  /** Sign-in code for the site page. Fixed here (tests), else made up and printed at start. */
  signinCode?: string;
  /** Passkey enrolment code. Fixed here (tests), else made up and printed at start. */
  enrolCode?: string;
  /** Where "Send to my phone" goes: the person's own number on the site's account, never taken from a request. */
  phone?: string;
}

export interface Person {
  readonly id: string;
  readonly name: string;
  readonly phone: string | undefined;
  readonly ledger: Ledger;
  readonly cart: Cart;
  readonly passkeys: Passkeys;
  readonly tools: readonly WrappedTool[];
  /** The options the live ledger is made with (clock, passkey `verify`), for a run opened from history. */
  ledgerOptions(): LedgerOptions;
  /** Registers this person's handlers on `ledger`: the setup `openBatch` runs. */
  equip(ledger: Ledger): void;
}

export interface PersonOptions {
  idleMs: number;
  stepTimeoutMs?: number;
  /** The site's clock: the ledger's, and a pending order's `expiresAt`. Default `Date.now`. */
  now?: () => number;
  history: HistoryStore;
  log?: (m: string) => void;
}

export function newPerson(cfg: PersonConfig, site: Site, opts: PersonOptions): Person {
  const passkeys = newPasskeys();
  const cart = newCart();
  const now = opts.now ?? Date.now;

  const ledgerOptions = (): LedgerOptions => ({
    now,
    // The only way to `confirmed`: this person's passkey over this record's own nonce, checked here.
    verify: (req) => verifyAssertion(site, passkeys, req),
    stepTimeoutMs: opts.stepTimeoutMs ?? 30_000,
  });

  /** The bridge and the D45 guard on `ledger`, with the grocery tools' handlers registered. */
  const equip = (ledger: Ledger) => {
    const bridge = webmcp(ledger, {
      actor: { kind: "agent", name: "Shopping agent", via: "mcp" },
      intent: "Shop for groceries",
      idleMs: opts.idleMs,
    });

    // D45: an undo in a run declines its pending order; the agent's next tool result says so.
    const guard = declineOrderOnUndo(ledger);

    return groceryTools(bridge, cart, { notice: guard.notice, now }).tools;
  };

  const ledger = new Ledger(ledgerOptions());
  const tools = equip(ledger);
  keepHistory(ledger, opts.history, { person: cfg.id, onError: (e) => opts.log?.(`[history] ${String(e)}`) });

  return {
    id: cfg.id,
    name: cfg.name,
    phone: cfg.phone,
    ledger,
    cart,
    passkeys,
    tools,
    ledgerOptions,
    equip: (l) => {
      equip(l);
    },
  };
}
