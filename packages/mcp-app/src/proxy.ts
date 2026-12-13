// The review view's `LedgerSource`: a mirror of the server ledger's redacted view, fed by tool
// results, acting only through the server's app-only tools with the capability token. No DOM.
import type { Batch, ChangeRecord, Ledger, Result, RevertAllResult, Summary } from "@ashiato/core";
import type { LedgerSource } from "@ashiato/elements";
import { APP_TOOLS, capabilityOf, capabilityRefused, viewOf } from "./protocol.js";
import type { Capability, ReviewView, ToolResultLike } from "./protocol.js";

/** What the proxy calls: the ext-apps `App`'s `callServerTool`, which the host proxies as `tools/call`. */
export interface ToolCaller {
  callServerTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<ToolResultLike>;
}

/** Reason for an undo or keep while the panel is read-only (no token, an expired one, or one for another run). */
export const READ_ONLY_REASON = "This panel can't undo here. Review and undo on the site.";

/** Reason for keep, which happens only on the site (the panel shows no Keep control). */
export const KEEP_ON_SITE_REASON = "Mark changes as checked on the site.";

/** Reason for challenge, confirm and decline, which never happen in the host. */
export const SITE_ONLY_REASON = "Only you can do this, on the site. Use the link to confirm there.";

const EMPTY: Summary = {
  applied: 0,
  reverted: 0,
  flagged: 0,
  reads: 0,
  pending: 0,
  confirmed: 0,
  declined: 0,
  failed: 0,
  expired: 0,
  total: 0,
  final: false,
};

const copy = <T>(v: T): T => structuredClone(v);
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const textOf = (r: ToolResultLike) =>
  (r.content ?? [])
    .map((c) => (c.type === "text" ? (c.text ?? "") : ""))
    .filter(Boolean)
    .join(" ");

const isResult = (v: unknown): v is Result =>
  !!v &&
  typeof v === "object" &&
  typeof (v as Result).ok === "boolean" &&
  ((v as Result).ok || typeof (v as { reason?: unknown }).reason === "string");

/**
 * A `LedgerSource` for the MCP App view (decision D35). `batch`, `current()`, `summary()` and `get()`
 * read a mirror of `structuredContent.ashiato` (the server's default `export()`, so no `before`,
 * `after` or `refs`). `revert`, `revertAll` and `keep` call the app-only tools with the capability
 * token from `_meta` (keep, like confirm, is the site's and always refuses); the mirror is updated from each reply and `change` fires before the action
 * resolves. `challenge`, `confirm` and `decline` always refuse, without a call: confirm happens on
 * the site. Without a token that is current for the view's batch, the source is read-only
 * (`writable` false) and makes no calls at all. A `mode` event fires whenever `writable` changes.
 */
export class McpReviewSource extends EventTarget implements LedgerSource {
  readonly #app: ToolCaller;
  readonly #now: () => number;
  #view: ReviewView = { batch: null, records: [], summary: EMPTY };
  #seen = new Map<string, ChangeRecord>();
  #cap: Capability | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #writable = false;
  /** A token this view held for its batch has expired or was refused: what it shows may be out of date. */
  #lost = false;

  constructor(app: ToolCaller, opts: { now?: () => number } = {}) {
    super();
    this.#app = app;
    this.#now = opts.now ?? (() => Date.now());
  }

  get batch(): Batch | null {
    return this.#view.batch ? copy(this.#view.batch) : null;
  }
  current(): ChangeRecord[] {
    return copy(this.#view.records);
  }
  summary(): Summary {
    return copy(this.#view.summary);
  }
  get(id: string): ChangeRecord | undefined {
    const r = this.#seen.get(id);

    return r && copy(r);
  }

  /** Whether undo and keep can go to the server now: a token, not expired, for the batch on view. */
  get writable(): boolean {
    return this.#writable;
  }

  /** Read-only because a token it held expired or the server refused it (not because none ever came). */
  get stale(): boolean {
    return this.#lost && !this.#writable;
  }

  /**
   * Takes a tool result (from the host's `ui/notifications/tool-result` or an app tool's reply):
   * mirrors its view and keeps its capability, if it has them. Returns whether it held a view.
   */
  hydrate(result: ToolResultLike): boolean {
    const cap = capabilityOf(result);

    if (cap) this.#setCap(cap);
    const view = viewOf(result);

    if (view) this.#apply(view);
    this.#updateMode();

    return !!view;
  }

  /** Re-reads the view through `review_state`, if there is a current token. */
  async refresh(): Promise<void> {
    if (!this.#writable) return;

    try {
      const r = await this.#app.callServerTool({ name: APP_TOOLS.state, arguments: { token: this.#cap!.token } });

      if (capabilityRefused(r)) return this.#drop();
      this.hydrate(r);
    } catch {
      /* stays as it was */
    }
  }

  async revert(id: string): Promise<Result> {
    return this.#act(APP_TOOLS.revert, { id });
  }
  async keep(_id: string): Promise<Result> {
    return { ok: false, reason: KEEP_ON_SITE_REASON };
  }

  async revertAll(opts?: { batch?: string }): Promise<RevertAllResult> {
    // The server always forces the token's batch; asking for another one is refused here.
    if (opts?.batch !== undefined && opts.batch !== this.#cap?.batch)
      return { ok: false, reason: READ_ONLY_REASON, reverted: 0 };
    const r = await this.#act(APP_TOOLS.revertAll, {});
    const reverted = (r as { reverted?: unknown }).reverted;

    return { ...r, reverted: typeof reverted === "number" ? reverted : 0 } as RevertAllResult;
  }

  challenge(_id: string): ReturnType<Ledger["challenge"]> {
    return { ok: false, reason: SITE_ONLY_REASON };
  }
  async confirm(_id: string, _proof: unknown): Promise<Result> {
    return { ok: false, reason: SITE_ONLY_REASON };
  }
  decline(_id: string): Result {
    return { ok: false, reason: SITE_ONLY_REASON };
  }

  /** Stops the expiry timer. */
  dispose(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  async #act(name: string, args: Record<string, unknown>): Promise<Result> {
    if (!this.#writable) return { ok: false, reason: READ_ONLY_REASON };
    let reply: ToolResultLike;

    try {
      reply = await this.#app.callServerTool({ name, arguments: { ...args, token: this.#cap!.token } });
    } catch (e) {
      return { ok: false, reason: `The site didn't answer: ${reasonOf(e)}` };
    }

    if (capabilityRefused(reply)) {
      this.#drop();

      return { ok: false, reason: textOf(reply) || READ_ONLY_REASON };
    }

    // The view first, so `change` has fired before the action resolves.
    this.hydrate(reply);
    const result = reply.structuredContent?.result;

    if (isResult(result)) return copy(result);

    return { ok: false, reason: textOf(reply) || "The site didn't answer." };
  }

  /** The server refused the token: forget it and go read-only. */
  #drop(): void {
    clearTimeout(this.#timer);
    this.#cap = null;
    this.#lost = true;
    this.#updateMode();
  }

  #setCap(cap: Capability): void {
    this.#cap = cap;
    clearTimeout(this.#timer);
    const wait = cap.expiresAt - this.#now();

    if (wait > 0) {
      this.#timer = setTimeout(() => this.#updateMode(), wait + 1);
      (this.#timer as { unref?: () => void }).unref?.();
    }
  }

  #updateMode(): void {
    const cap = this.#cap;
    const batch = this.#view.batch;
    const writable = !!cap && cap.expiresAt > this.#now() && !!batch && cap.batch === batch.id;

    if (writable) this.#lost = false;
    else if (this.#writable) this.#lost = true;

    if (writable === this.#writable) return;
    this.#writable = writable;
    this.dispatchEvent(new CustomEvent("mode", { detail: { writable } }));
  }

  /** Replaces the mirror, then fires one event per difference (all state settled first). */
  #apply(view: ReviewView): void {
    const old = this.#view;
    const before = new Map(old.records.map((r) => [r.id, JSON.stringify(r)]));
    this.#view = copy(view);

    for (const r of this.#view.records) this.#seen.set(r.id, r);
    const events: [string, unknown][] = [];
    const ob = old.batch;
    const nb = this.#view.batch;

    if (nb && nb.id !== ob?.id) {
      events.push(["batchstart", nb]);

      if (!nb.running) events.push(["batchend", nb]);
    } else if (nb && ob && ob.running && !nb.running) {
      events.push(["batchend", nb]);
    }

    const now = new Set<string>();

    for (const r of this.#view.records) {
      now.add(r.id);

      if (before.get(r.id) !== JSON.stringify(r)) events.push(["change", r]);
    }

    // A record that left the view (decided, or from an earlier batch) is announced with its last state.
    for (const r of old.records) if (!now.has(r.id)) events.push(["change", r]);

    for (const [type, detail] of events) this.dispatchEvent(new CustomEvent(type, { detail: copy(detail) }));
  }
}

/** The parts of the ext-apps `App` the view uses. */
export interface AppLike extends ToolCaller {
  ontoolresult?: ((result: ToolResultLike) => void) | undefined;
}

export interface ViewElement {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  refresh?(): void;
}

export interface ViewDocument {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", fn: () => void): void;
}

/**
 * Wires the view: tool results hydrate the source; mounting (with a valid token), the first tool
 * result and every return to visible re-read `review_state`. `ashi-review` gets `actions="undo"` (no
 * Keep: keep is the site's) while the source is writable, `actions="none"` otherwise, and is
 * refreshed on each switch so site text can say the view may be out of date. Set before
 * `app.connect()`, so no tool result is missed.
 */
export function wireView(o: { app: AppLike; source: McpReviewSource; element: ViewElement; doc: ViewDocument }): void {
  const { app, source, element, doc } = o;

  const mode = () => {
    element.setAttribute("actions", source.writable ? "undo" : "none");
    element.refresh?.();
  };

  source.addEventListener("mode", mode);
  mode();
  void source.refresh();
  let loaded = false;
  app.ontoolresult = (result) => {
    source.hydrate(result);

    if (!loaded) {
      loaded = true;
      void source.refresh();
    }
  };

  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "visible") void source.refresh();
  });
}
