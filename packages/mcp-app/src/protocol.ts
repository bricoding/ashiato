// What the MCP server and the review view agree on. No DOM, no SDK: the server (Node) and the
// view (the ui:// bundle) both import it.
import type { Batch, ChangeRecord, Result, RevertAllResult, Summary } from "@ashiato/core";

/** The review panel's resource. */
export const REVIEW_URI = "ui://ashiato/review";

/** MCP Apps' HTML profile (the ext-apps SDK's `RESOURCE_MIME_TYPE`). */
export const REVIEW_MIME = "text/html;profile=mcp-app";

/**
 * The app-only tools (`_meta.ui.visibility: ["app"]`). Each takes the capability `token`; `undo_change`
 * also takes a record `id` (`undo_all` always covers the token's batch). There is no keep tool: anyone
 * holding the MCP bearer token can call these, so keep (marking a change reviewed) stays on the site.
 */
export const APP_TOOLS = {
  state: "review_state",
  revert: "undo_change",
  revertAll: "undo_all",
} as const;

/**
 * `structuredContent.capability` of an app-tool reply when the server refused the token (expired,
 * unknown after a restart, another person's or batch's). The view drops its token and goes read-only.
 */
export const CAPABILITY_REFUSED = "refused";

/** The key in a tool result's `_meta` that carries the capability. Never in `structuredContent` or text. */
export const CAPABILITY_META = "ashiato/capability";

/** The person actions a capability may allow. Never confirm, decline or keep. */
export type CapabilityAction = "revert" | "revert-all";

/**
 * What the view gets in `_meta[CAPABILITY_META]`. `token` is opaque; the server holds what it allows
 * (person, batch, actions, expiry) and checks it on every call. `batch` and `expiresAt` are copies,
 * so the view knows when to go read-only.
 */
export interface Capability {
  token: string;
  batch: string;
  expiresAt: number;
  actions: CapabilityAction[];
}

/**
 * The panel's view of the ledger, as `structuredContent.ashiato`. Assume the model can read it:
 * default `export()` records only (no `before`, `after`, `refs` or `actor.operator`), `summary()`,
 * `batch` and the status line. Never a token.
 */
export interface ReviewView {
  /**
   * Added in protocol 0.1; `reviewView()` always sets it. Optional so the panel reads a sender that
   * predates it. A reader ignores fields it doesn't know.
   */
  protocol?: typeof PROTOCOL_VERSION;
  batch: Batch | null;
  records: ChangeRecord[];
  summary: Summary;
  /**
   * The status line for the person (D52): `statusLine(summary, siteText)` from `@ashiato/mcp-app`, in the
   * site's words. A host draws it under the agent's reply as its own UI and speaks it once per run.
   * The finish tool's result also ends with it as text, for hosts without UI (other calls' text stays
   * their own line, D32). Absent from an older server's view.
   */
  status?: string;
}

/** The Ashiato protocol version the view speaks (`docs/PROTOCOL.md`). Additive changes bump the minor. */
export const PROTOCOL_VERSION = "0.1";

/** What `reviewView` reads of a ledger: a `Ledger` on the site's server satisfies it. */
export interface ViewLedger {
  readonly batch: Batch | null;
  export(): ChangeRecord[];
  summary(): Summary;
}

/**
 * The server's `structuredContent.ashiato`: the default `export()` (no `before`, `after`, `refs` or
 * `actor.operator`), `summary()`, `batch` and the protocol version. Never a token.
 */
export function reviewView(ledger: ViewLedger): ReviewView {
  return { protocol: PROTOCOL_VERSION, batch: ledger.batch, records: ledger.export(), summary: ledger.summary() };
}

/** `structuredContent` of every tool result that carries the panel's view. */
export interface ViewContent {
  /**
   * The call's own text content, repeated. Some hosts give the model `structuredContent` instead of the
   * text (Claude Code, 2026-12-02), so an agent tool's answer must be here too or the model never sees it.
   */
  text?: string[];
  ashiato: ReviewView;
}

/** `structuredContent` of an app-only action: the ledger's own result, unchanged, and the view after it. */
export interface ActionContent extends ViewContent {
  result: Result | RevertAllResult;
}

/** The parts of MCP's `CallToolResult` this package reads. */
export interface ToolResultLike {
  content?: readonly { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The view in a tool result, if it holds a well-formed one. */
export function viewOf(result: ToolResultLike | undefined): ReviewView | null {
  const v = result?.structuredContent?.ashiato;

  if (!isObj(v) || !Array.isArray(v.records) || !isObj(v.summary)) return null;

  if (v.batch !== null && !(isObj(v.batch) && typeof v.batch.id === "string")) return null;

  if (!v.records.every((r) => isObj(r) && typeof r.id === "string" && typeof r.batch === "string")) return null;
  // An older server sends no status; one that isn't text is dropped, never shown.
  const { status, ...rest } = v;

  return (typeof status === "string" ? { ...rest, status } : rest) as unknown as ReviewView;
}

/** The status line in a tool result (`structuredContent.ashiato.status`), if it holds one. */
export function statusOf(result: ToolResultLike | undefined): string | null {
  const v = result?.structuredContent?.ashiato;

  return isObj(v) && typeof v.status === "string" && v.status ? v.status : null;
}

/** Whether an app-tool reply says the server refused the token. */
export const capabilityRefused = (result: ToolResultLike | undefined) =>
  result?.structuredContent?.capability === CAPABILITY_REFUSED;

/** The capability in a tool result's `_meta`, if it holds a well-formed one. */
export function capabilityOf(result: ToolResultLike | undefined): Capability | null {
  const c = result?._meta?.[CAPABILITY_META];

  if (
    !isObj(c) ||
    typeof c.token !== "string" ||
    !c.token ||
    typeof c.batch !== "string" ||
    typeof c.expiresAt !== "number"
  )
    return null;

  const actions = Array.isArray(c.actions)
    ? c.actions.filter((a): a is CapabilityAction => a === "revert" || a === "revert-all")
    : [];

  return { token: c.token, batch: c.batch, expiresAt: c.expiresAt, actions };
}
