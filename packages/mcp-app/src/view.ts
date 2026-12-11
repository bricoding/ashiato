// The review panel inside the MCP host: the bundle's entry. `ashi-review` in harness mode, bound to
// an `McpReviewSource` fed by the host's tool results. Built into one self-contained HTML file by
// `build.ts`; it loads nothing over the network (the default MCP Apps CSP has `connect-src 'none'`).
import { App, PostMessageTransport, applyDocumentTheme } from "@modelcontextprotocol/ext-apps";
import { connect } from "@ashiato/elements";
import { McpReviewSource, wireView } from "./proxy.js";
import type { ToolResultLike } from "./protocol.js";

/** What the server writes into the page (`#ashi-config`): site URLs and words. Not secret. */
export interface ViewConfig {
  /** The site's name in link text, e.g. "Fresh Market". */
  siteName: string;
  /** Where pending items link to confirm (the site's own confirm page). `{id}` is filled per row by `ashi-review` with that order's own record id. */
  confirmHref: string;
  /** Where the person reviews and undoes on the site (the read-only panel's link). */
  reviewHref: string;
  /**
   * The site's words for an irreversible item it cancelled because the person undid a change in the
   * same run (a site rule, such as the grocery site's D45). Shown on a declined item whose run has an
   * undone change. Omitted: every such item reads "You declined this."
   */
  cancelledOnUndo?: string;
  /**
   * The site's words for an irreversible item it cancelled because the agent changed the cart
   * afterwards: a reversible record with a later `seq`, not undone, and no undone change in the item's
   * own run (which `cancelledOnUndo` takes first). Omitted: such items read "You declined this."
   */
  replacedByChange?: string;
}

const config = JSON.parse(document.getElementById("ashi-config")?.textContent ?? "{}") as ViewConfig;
const element = document.querySelector("ashi-review")!;

element.setAttribute("surface", "harness");

element.setAttribute("confirm-href", config.confirmHref);

element.setAttribute("review-href", config.reviewHref);

const app = new App({ name: "Ashiato review", version: "0.0.0" }, {});
const source = new McpReviewSource({ callServerTool: (p) => app.callServerTool(p) as Promise<ToolResultLike> });

connect(source, {
  review: {
    harnessLink: () => `Confirm on ${config.siteName}`,
    declinedNote: (r, records) =>
      config.cancelledOnUndo && records.some((x) => x.batch === r.batch && x.status === "reverted")
        ? config.cancelledOnUndo
        : config.replacedByChange &&
            records.some((x) => x.risk === "reversible" && x.seq > r.seq && x.status !== "reverted")
          ? config.replacedByChange
          : "You declined this.",
    // Read-only after a token expired or was refused: say so next to the way out.
    siteLink: () => `Review and undo on ${config.siteName}${source.stale ? " · This may be out of date" : ""}`,
  },
});

wireView({
  app: {
    callServerTool: (p) => app.callServerTool(p) as Promise<ToolResultLike>,
    set ontoolresult(fn: ((r: ToolResultLike) => void) | undefined) {
      app.ontoolresult = fn as typeof app.ontoolresult;
    },
  },
  source,
  element: element as Element & { refresh?(): void },
  doc: document,
});

// Links leave through the host (a sandboxed frame can't open the site itself), never by navigating this frame.
document.addEventListener("click", (e) => {
  const a = e.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement && !!n.href);

  if (!a) return;
  e.preventDefault();
  void app.openLink({ url: a.href }).catch(() => {});
});

// The host's theme sets `data-theme` and `color-scheme` on the root, which the tokens follow. Until the host
// says (or if it never does), the tokens follow `prefers-color-scheme`.
app.addEventListener("hostcontextchanged", (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
});

void app.connect(new PostMessageTransport(window.parent, window.parent)).then(() => {
  const theme = app.getHostContext()?.theme;

  if (theme) applyDocumentTheme(theme);
});
