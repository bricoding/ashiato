// A fake MCP Apps host for the Playwright test (D37). It uses the ext-apps SDK's own host side,
// `AppBridge`, over `PostMessageTransport`, so the test proves the panel against the SDK rather
// than against our reading of the protocol. The MCP client is the test's (Node, with the bearer
// token): this page reaches it through `window.hostCallTool`, which Playwright exposes.
//
// Like a real host it renders the panel in a sandboxed frame (`allow-scripts` only: an opaque
// origin, no same-origin access, no popups, no top navigation) under the spec's default CSP, with
// `connect-src 'none'`, so the panel must be self-contained. Links leave through `ui/open-link`.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

type CallToolParams = { name: string; arguments?: Record<string, unknown> };

type ToolResult = {
  content: unknown[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
};

declare global {
  interface Window {
    /** Exposed by the test: a `tools/call` through the host's MCP client. The host refuses non-app tools itself first. */
    hostCallTool(params: CallToolParams): Promise<ToolResult>;
    /** Exposed by the test: the tools' visibility, from `tools/list`. */
    hostAppTools(): Promise<string[]>;
    fakeHost: {
      /** `theme` goes in the host context at initialise, like a host that already knows its theme. */
      mount(html: string, opts?: { dropMeta?: boolean; theme?: "light" | "dark" }): Promise<void>;
      /** The host switches theme: a `host-context-changed` notification, and the page behind the panel follows. */
      setTheme(theme: "light" | "dark"): void;
      sendToolResult(result: ToolResult, tool?: string): Promise<void>;
      /**
       * Shows the agent's (scripted) reply in the chat, and under it the status line of the last tool
       * result (`structuredContent.ashiato.status`, D52) as the host's own UI, not the model's words.
       */
      reply(text: string): void;
      /** Dispatches `batchstart` (the run's first result reached the host) and `batchend` (the finish tool's result did). */
      events: EventTarget;
      /** Every `tools/call` the panel asked for, by name, refused ones included. */
      calls: string[];
      /** Every link the panel asked the host to open. */
      links: string[];
    };
  }
}

/** The MCP Apps default CSP for a resource without `_meta.ui.csp` (spec 2026-01-26). */
const CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; object-src 'none'; frame-src 'none'; base-uri 'self'; connect-src 'none'";

/**
 * How this host speaks the status line (query flag, one per broken variant). The good host draws it
 * once, at the end of the run, in the one live region on the page. The others each break one rule:
 * `silent` never speaks it, `doubled` speaks it twice, `chatty` speaks every tool result's line as it
 * arrives, `wrongcount` draws a wrong count, `early` speaks it 100 ms before it delivers the finish
 * result (the first `batchend` the page sees). `steal` and `stealframe` speak it right but move the person's focus on every
 * result: to the status line, or into the panel's frame.
 */
const flags = new URLSearchParams(location.search);

const mode = (["silent", "doubled", "chatty", "wrongcount", "early", "steal", "stealframe"] as const).find((m) =>
  flags.has(m),
);

const FINISH_TOOL = "review_cart_changes";
const events = new EventTarget();
let started = false;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const statusBox = () => document.getElementById("host-status")!;

if (mode !== "silent") {
  statusBox().setAttribute("role", "status");
  statusBox().setAttribute("aria-live", "polite");
}

/** Draws the status line as the host's own UI. In every mode but `silent` the box is the page's one live region. */
function drawStatus(status: string): void {
  statusBox().textContent =
    mode === "wrongcount" ? status.replace(/\d+(?= changes? applied)/, (n) => String(Number(n) + 1)) : status;
}

let bridge: AppBridge | null = null;
let lastStatus: string | null = null;
let dropMeta = false;
const calls: string[] = [];
const links: string[] = [];

/** The chat page takes the theme too, so the panel sits on the colour a real transcript would give it. */
function paint(theme: "light" | "dark" | undefined): void {
  document.documentElement.style.colorScheme = theme ?? "";
  document.body.style.background = theme === "dark" ? "#1f1f1f" : "";
  document.body.style.color = theme === "dark" ? "#ececec" : "";
}

function setTheme(theme: "light" | "dark"): void {
  if (!bridge) throw new Error("No panel mounted.");
  paint(theme);
  bridge.setHostContext({ theme });
}

async function mount(html: string, opts: { dropMeta?: boolean; theme?: "light" | "dark" } = {}): Promise<void> {
  paint(opts.theme);
  dropMeta = !!opts.dropMeta;
  calls.length = 0;
  links.length = 0;
  started = false;
  statusBox().textContent = "";
  await bridge?.close().catch(() => {});
  // Everything slow happens before the frame exists: once it is in the page, the panel may say hello at any
  // moment, and nothing may await between adding it and listening, or the hello is lost and mount never returns.
  const appTools = new Set(await window.hostAppTools());
  const frames = document.getElementById("frames")!;
  frames.replaceChildren();
  const iframe = document.createElement("iframe");
  iframe.title = "Ashiato review panel";
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.srcdoc = html.replace(/<head>/i, `<head><meta http-equiv="Content-Security-Policy" content="${CSP}">`);
  frames.append(iframe);

  const b = new AppBridge(
    null,
    { name: "fake-host", version: "0.0.0" },
    { openLinks: {}, serverTools: {} },
    {
      hostContext: opts.theme ? { theme: opts.theme } : {},
    },
  );

  const initialized = new Promise<void>((resolve) => {
    b.oninitialized = () => resolve();
  });

  b.oncalltool = async (params) => {
    calls.push(params.name);

    // As the spec says hosts must: a view may only call tools whose visibility includes "app".
    if (!appTools.has(params.name)) throw new Error(`Tool ${params.name} is not callable by apps.`);

    return (await window.hostCallTool(params)) as never;
  };

  b.onopenlink = async ({ url }) => {
    links.push(url);
    window.open(url, "_blank");

    return {};
  };

  await b.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
  bridge = b;
  await initialized;
}

async function sendToolResult(result: ToolResult, tool?: string): Promise<void> {
  if (!bridge) throw new Error("No panel mounted.");

  if (!started) {
    started = true;
    events.dispatchEvent(new Event("batchstart"));
  }

  const status = (result.structuredContent?.ashiato as { status?: unknown } | undefined)?.status;

  if (typeof status === "string" && status) lastStatus = status;
  // The panel's own ledger marks `batchend` when the result reaches it, so an early host speaks before it delivers the result.
  const finished = tool === FINISH_TOOL;

  if (finished && mode === "early" && lastStatus) {
    drawStatus(lastStatus);
    await sleep(100);
  }

  // Some hosts (ChatGPT, Cursor, per 2026 reports) drop custom _meta before the view.
  const { _meta, ...rest } = result;
  await bridge.sendToolResult((dropMeta ? rest : { ...rest, ...(_meta ? { _meta } : {}) }) as never);

  if (mode === "steal") {
    statusBox().tabIndex = -1;
    statusBox().focus();
  }

  if (mode === "stealframe") document.querySelector("iframe")?.contentWindow?.focus();

  if (finished) {
    events.dispatchEvent(new Event("batchend"));
    started = false;
  }

  if (!lastStatus || mode === "early" || (!finished && mode !== "chatty")) return;
  // A beat after the mark, so the speech is never stamped before the event it follows.
  await sleep(50);
  drawStatus(lastStatus);

  if (finished && mode === "doubled") {
    await sleep(300);
    statusBox().textContent = "";
    await sleep(50);
    drawStatus(lastStatus);
  }
}

function reply(text: string): void {
  const message = document.createElement("article");
  message.className = "reply";
  const said = document.createElement("p");
  said.textContent = text;
  message.append(said);

  if (lastStatus) {
    // The host's own words around the site's line: state as text, under the reply.
    const status = document.createElement("p");
    status.className = "status";
    const label = document.createElement("strong");
    label.textContent = "Status from the site: ";
    const line = document.createElement("span");
    line.className = "status-line";
    line.textContent = lastStatus;
    status.append(label, line);
    message.append(status);
  }

  document.getElementById("chat")!.append(message);
}

window.fakeHost = { mount, setTheme, sendToolResult, reply, events, calls, links };
