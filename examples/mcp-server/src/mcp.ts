// The MCP side: one `McpServer` per request (the SDK's stateless `createMcpHandler`), bound to the
// person the bearer token names. Agent tools are the grocery tools through the @ashiato/webmcp
// bridge's logic; the panel's undo, Undo all and refresh are app-only and token-gated. There is no
// keep tool: whoever holds the MCP bearer token sees the capability too, so keep stays on the site.
import { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { APP_TOOLS, CAPABILITY_META, CAPABILITY_REFUSED, REVIEW_MIME, REVIEW_URI, reviewView } from "@ashiato/mcp-app";
import type { ActionContent, ReviewView, ViewContent } from "@ashiato/mcp-app";
import { statusLine } from "@ashiato/core";
import type { Result, RevertAllResult, StatusText } from "@ashiato/core";
import * as z from "zod/v4";
import type { Capabilities, Use } from "./capability.ts";
import { cartText, catalogText } from "./cart-text.ts";
import type { Person } from "./people.ts";
import type { WrappedTool } from "@ashiato/webmcp";

/** The site's confirm page for one record (D50), built from the site's own origin and a record id, never from a request. `{id}` stays as a template slot. */
export const confirmUrl = (origin: string, id: string) =>
  `${origin}/confirm/${id === "{id}" ? id : encodeURIComponent(id)}`;

/** The site's words for the status line (D52): the grocery site's only irreversible action is the order. */
export const siteStatusText = (siteName: string): StatusText => ({
  pending: (n) =>
    n === 1
      ? `1 order is waiting for you to confirm on ${siteName}. It is not done.`
      : `${n} orders are waiting for you to confirm on ${siteName}. They are not done.`,
});

/**
 * The view the panel gets: default `export()` (no before, after, refs or operator), summary, batch, the
 * protocol version and the status line. Never a token. While an order waits, the status line ends with
 * the confirm page of the oldest one (D50), built from the site's origin and the record id. As text it
 * reaches the model only in the finish tool's result (D32), and the link grants nothing.
 */
export const viewOf = (p: Person, siteName: string, origin: string): ReviewView & { status: string } => {
  const view = reviewView(p.ledger);
  const first = view.records.find((r) => r.risk === "irreversible" && r.status === "pending");
  // The sentences (what `replyCheck` is given) and the link sentence stay separate until here.
  const sentences = statusLine(view.summary, siteStatusText(siteName));

  const where = first
    ? ` Confirm the ${view.summary.pending > 1 ? "first " : ""}order here: ${confirmUrl(origin, first.id)}`
    : "";

  return { ...view, status: sentences + where };
};

const sku = z.string().describe('Product id, for example "sourdough" or "oat-milk".');
const qty = z.number().int().min(1).max(20);

/** Input schemas for the grocery tools. Loose on purpose: the site's `describe` validates and words the refusal. */
export const INPUTS: Record<string, z.ZodObject> = {
  get_order_history: z.object({ limit: z.number().int().min(1).max(10).optional() }),
  add_to_cart: z.object({ sku, qty }),
  substitute_item: z.object({ want: sku, use: sku, qty }),
  set_quantity: z.object({ sku, qty }),
  remove_from_cart: z.object({ sku }),
  place_order: z.object({ delivery: z.enum(["sat-9-11"]) }),
  review_cart_changes: z.object({}),
};

/** The grocery site's finish tool (`bridge.finishTool` in `examples/grocery/src/tools.ts`). */
const FINISH_TOOL = "review_cart_changes";

/** The tools whose result says what the cart holds now: otherwise the model never sees quantities, prices or the total. */
const CART_TOOLS = new Set(["add_to_cart", "substitute_item", "set_quantity", "remove_from_cart", "place_order"]);

/** The grocery tools name an unknown product in this sentence; the model also needs the ids that exist. */
const UNKNOWN_PRODUCT = 'There is no product "';

export const text = (...lines: string[]) => lines.filter(Boolean).map((t) => ({ type: "text" as const, text: t }));

/**
 * The bridge's annotations, MCP's names only (D53): irreversible tools say `destructiveHint: true`,
 * reads `readOnlyHint: true`. WebMCP's `consequentialHint` has no MCP counterpart and stays out.
 * A reversible tool with no `destructiveHint` gets MCP's default (true): hosts may still ask.
 */
const MCP_HINTS = ["title", "readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const;

export const mcpAnnotations = (a: WrappedTool["annotations"]) =>
  Object.fromEntries(MCP_HINTS.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

export function buildServer(
  person: Person,
  caps: Capabilities,
  html: () => Promise<string>,
  siteName: string,
  origin: string,
  /** One line per tool call: which tool, and whether the panel's undo token went out or a panel call was refused. */
  log: (message: string) => void = () => {},
): McpServer {
  const view = () => viewOf(person, siteName, origin);
  const server = new McpServer({ name: "ashiato-grocery", version: "0.0.0" });

  server.registerResource(
    "review",
    REVIEW_URI,
    { title: "Review the agent's changes", mimeType: REVIEW_MIME },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: REVIEW_MIME, text: await html() }],
    }),
  );

  // Agent tools: model-only (the panel never calls them). Only the finish tool shows the review panel: a host draws a
  // panel per result that asks for one, so one per run, at the end, instead of one per step.
  for (const tool of person.tools) {
    server.registerTool(
      tool.name,
      {
        ...(tool.title ? { title: tool.title } : {}),
        description: tool.description,
        inputSchema: INPUTS[tool.name] ?? z.object({}),
        annotations: mcpAnnotations(tool.annotations),
        _meta: {
          ui:
            tool.name === FINISH_TOOL ? { resourceUri: REVIEW_URI, visibility: ["model"] } : { visibility: ["model"] },
        },
      },
      async (args: unknown, ctx) => {
        const r = await tool.execute(args, { signal: ctx.mcpReq.signal });
        const batch = person.ledger.batch;

        log(`[mcp] agent called ${tool.name}${batch ? " (undo token sent in _meta)" : ""}`);
        const ashiato = view();
        const { status } = ashiato;

        // Each call's own lines (D32). The finish tool adds the person's status line (D52), so a host
        // without UI hears it once per run; every result carries it in structuredContent for the host's own UI.
        const lines = [
          ...(r.content.length ? r.content : text("Done.")),
          ...(r.isError && r.content.some((c) => c.text.includes(UNKNOWN_PRODUCT)) ? text(catalogText()) : []),
          ...(!r.isError && CART_TOOLS.has(tool.name) ? text(cartText(person.cart, siteName)) : []),
          ...(tool.name === FINISH_TOOL ? text(status) : []),
        ];

        // The text first, again in structuredContent: some hosts give the model only that (finding I).
        const content: ViewContent = { text: lines.map((l) => l.text), ashiato };

        return {
          content: lines,
          ...(r.isError ? { isError: true } : {}),
          structuredContent: content as unknown as Record<string, unknown>,
          // The capability goes only here: never in structuredContent or text (D34).
          ...(batch ? { _meta: { [CAPABILITY_META]: caps.issue(person.id, batch.id) } } : {}),
        } satisfies CallToolResult;
      },
    );
  }

  // App-only tools (`visibility: ["app"]`): hosts leave them out of the agent's list and accept them only from the view.
  const appOnly = { ui: { visibility: ["app"] } };
  const token = z.string().min(1).max(200);

  const gate = (args: { token: string }, use: Use) => {
    const g = caps.check(args.token, person.id, use);

    log(`[mcp] panel called ${use}: ${g.ok ? "ok" : `refused (${g.reason})`}`);

    return g;
  };

  /** The token didn't fit: marked, so the panel drops it and goes read-only. No view either. */
  const refused = (reason: string): CallToolResult => ({
    isError: true,
    content: text(reason),
    structuredContent: { capability: CAPABILITY_REFUSED },
  });

  const notInReview = (): CallToolResult => ({
    isError: true,
    content: text("That change isn't part of this review. Review and undo on the site."),
  });

  const reply = (result: Result | RevertAllResult, line: string): CallToolResult => {
    const content: ActionContent = { ashiato: view(), result };

    return {
      content: text(line),
      structuredContent: content as unknown as Record<string, unknown>,
      ...(result.ok ? {} : { isError: true }),
    };
  };

  /** A record in the token's batch, or a refusal. Earlier batches' undecided records stay out of reach. */
  const inBatch = (id: string, batch: string) => {
    const r = person.ledger.get(id);

    return r && r.batch === batch ? r : undefined;
  };

  server.registerTool(
    APP_TOOLS.state,
    {
      description: "The review panel's current view of this run. Panel only.",
      inputSchema: z.object({ token }),
      _meta: appOnly,
    },
    async (args) => {
      const g = gate(args, "read");

      if (!g.ok) return refused(g.reason);
      const content: ViewContent = { ashiato: view() };

      return {
        content: text(person.ledger.toAgentText()),
        structuredContent: content as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    APP_TOOLS.revert,
    {
      description: "Undo one change, for the person, from the review panel. Panel only.",
      inputSchema: z.object({ token, id: z.string().min(1).max(200) }),
      _meta: appOnly,
    },
    async (args) => {
      const g = gate(args, "revert");

      if (!g.ok) return refused(g.reason);
      const r = inBatch(args.id, g.batch);

      if (!r) return notInReview();
      const result = await person.ledger.revert(r.id);

      return reply(result, result.ok ? `Undone: ${r.summary}.` : `Not undone: ${result.reason}`);
    },
  );

  server.registerTool(
    APP_TOOLS.revertAll,
    {
      description: "Undo every change of this run, for the person, from the review panel. Panel only.",
      inputSchema: z.object({ token }),
      _meta: appOnly,
    },
    async (args) => {
      const g = gate(args, "revert-all");

      if (!g.ok) return refused(g.reason);
      // Always the token's batch, whatever else the ledger holds.
      const result = await person.ledger.revertAll({ batch: g.batch });
      const n = result.reverted;

      return reply(
        result,
        result.ok ? `Undone: ${n} ${n === 1 ? "change" : "changes"}.` : `Undo all stopped: ${result.reason}`,
      );
    },
  );

  return server;
}
