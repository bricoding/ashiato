// The review panel's capability tokens (D34). Opaque random strings; their scope lives only here:
// one person, one batch, the allowed actions and an expiry. Every app-only tool call is checked
// against all four. Replay within the expiry is accepted (the actions are idempotent and reversible).
import { randomBytes } from "node:crypto";
import type { Capability, CapabilityAction } from "@ashiato/mcp-app";

/** What a token allows. `read` is `review_state`; every token allows it for its own batch. */
export type Use = CapabilityAction | "read";

interface Grant {
  person: string;
  batch: string;
  actions: Set<CapabilityAction>;
  expiresAt: number;
}

/** Undo and Undo all only. Never keep, confirm or decline: whoever holds the MCP bearer token can use this token. */
export const ALL_ACTIONS: readonly CapabilityAction[] = ["revert", "revert-all"];

/** Shown to the panel (and so maybe to the model) when a token doesn't fit. Says nothing about which part failed. */
export const TOKEN_REFUSED = "This review has expired or doesn't cover that change. Review and undo on the site.";

export function capabilities(opts: { ttlMs: number; now?: () => number }) {
  const now = opts.now ?? (() => Date.now());
  const grants = new Map<string, Grant>();

  const sweep = () => {
    const t = now();

    for (const [k, g] of grants) if (g.expiresAt <= t) grants.delete(k);
  };

  return {
    /** A new token for this person's batch. */
    issue(person: string, batch: string, actions: readonly CapabilityAction[] = ALL_ACTIONS): Capability {
      sweep();
      const token = randomBytes(32).toString("base64url");
      const expiresAt = now() + opts.ttlMs;
      grants.set(token, { person, batch, actions: new Set(actions), expiresAt });

      return { token, batch, expiresAt, actions: [...actions] };
    },
    /** The batch a token covers, if it is known, unexpired, this person's, and allows `use`. */
    check(token: unknown, person: string, use: Use): { ok: true; batch: string } | { ok: false; reason: string } {
      const g = typeof token === "string" ? grants.get(token) : undefined;

      if (
        !g ||
        g.expiresAt <= now() ||
        g.person !== person ||
        (use !== "read" && !g.actions.has(use as CapabilityAction))
      ) {
        return { ok: false, reason: TOKEN_REFUSED };
      }

      return { ok: true, batch: g.batch };
    },
  };
}

export type Capabilities = ReturnType<typeof capabilities>;
