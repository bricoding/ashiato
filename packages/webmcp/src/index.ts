/**
 * @ashiato/webmcp: a thin WebMCP bridge. Every tool call an agent makes becomes a ledger record
 * with the site's registered risk. Each result is that call's own line (plus the site's text); the
 * site's finish tool returns the ledger's full `toAgentText()`. Checked against the WebMCP
 * draft of 2026-11-19 (see README): `document.modelContext.registerTool(tool, { signal })`,
 * `execute(input, { signal })`, any JSON-serializable result.
 *
 * Uses only frozen `Ledger` members: register, record, startBatch, endBatch, setActive, batch, toAgentText.
 */
import type { Actor, ChangeRecord, ExternalRef, Handler, Ledger, RecordInput, Risk, Target } from "@ashiato/core";

export interface TextContent {
  type: "text";
  text: string;
}

/** What every wrapped tool returns: MCP's `CallToolResult` shape, which is JSON-serializable as WebMCP asks. */
export interface ToolResult {
  content: TextContent[];
  /**
   * The site's own `structuredContent`, passed through unchanged on the paths that return the site's
   * result (a read, an applied change). A tool with an `outputSchema` must return one under MCP, and
   * some hosts give the model only this. Never on a refused, failed or pending call: the site's tool
   * didn't run, or its result isn't the agent's to see.
   */
  structuredContent?: StructuredContent;
  isError?: boolean;
}

/** MCP's `structuredContent`: a JSON object whose shape the site's own tool defines. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- exported type: MCP's `structuredContent` is a JSON object the site shapes
export type StructuredContent = { [key: string]: unknown };

/**
 * Tool annotations: WebMCP's (draft of 2026-11-24; all default false) and MCP's (2026-07-28;
 * `destructiveHint` and `openWorldHint` default true there). All are hints. The bridge reads only
 * the site's own: a tool from another server's `tools/list` never reaches `wrapTool`.
 */
export interface ToolAnnotations {
  /** WebMCP and MCP: only reads, changes nothing. `true` makes a tool with no `risk` a read. */
  readOnlyHint?: boolean;
  /** WebMCP: significant, real-world or irreversible. Never lowered below irreversible. */
  consequentialHint?: boolean;
  /** MCP: `false` means only additive updates; with a `revert` and no `risk`, reversible. */
  destructiveHint?: boolean;
  /** MCP. Passed through; no effect on risk. */
  idempotentHint?: boolean;
  /** MCP. Passed through; no effect on risk. */
  openWorldHint?: boolean;
  /** MCP. Passed through. */
  title?: string;
  /** WebMCP. Passed through; no effect on risk. */
  untrustedContentHint?: boolean;
  /** WebMCP. Passed through; no effect on risk. */
  debugging?: boolean;
}

/** The second argument WebMCP passes to `execute`: `{ signal }` in the 2026-11 draft. Passed through as is. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- exported type: WebMCP's options object is passed through as is
export type ExecuteOptions = { signal?: AbortSignal } & Record<string, unknown>;

/**
 * What the site's `execute` gets second: WebMCP's options (none at confirm) plus `record`, a copy of
 * the change record. Use `record.id` as the idempotency key and to tie a server call to the
 * person's verified approval of exactly this record.
 */
export type SiteExecuteOptions = ExecuteOptions & { record: ChangeRecord };

/** The site's tool, as it would hand it to `registerTool`. */
export interface ToolDef<A = any> {
  name: string;
  title?: string;
  description: string;
  inputSchema?: object;
  outputSchema?: object;
  annotations?: ToolAnnotations;
  /**
   * The site's change. It always gets the record's `after`: the call's arguments, or what the site's
   * `after(args)` returned. Reads: runs after the call is recorded, and its result goes to the agent.
   * Reversible: runs as the ledger's `apply`; throw to refuse (nothing is stored). Irreversible: runs
   * only when the person confirms, with the call's arguments and no options.
   */
  // oxlint-disable-next-line anti-slop/no-unknown-returns -- exported API: the site's result can be any JSON value
  execute(args: A, options: SiteExecuteOptions): unknown;
}

/** Site-written description of one call. Everything the person reads comes from here, not from the agent. */
export interface Description {
  target: Target;
  /** Required for a reversible call; without it the call is held as irreversible. */
  before?: unknown;
  summary: string;
  beforeText?: string;
  afterText?: string;
  flag?: { reason: string };
  expiresAt?: number;
  refs?: ExternalRef[];
}

export interface WrapOptions<A = any, F = A> {
  /**
   * The lowest risk this tool can have. The agent's arguments never set or lower it. Optional when
   * the site's own `annotations` imply one (D53): `readOnlyHint: true` → read, `destructiveHint:
   * false` with a `revert` → reversible, any other risk hint (including `destructiveHint: true`)
   * → irreversible. Given, it wins over annotations, but one that would lower theirs throws:
   * `consequentialHint: true` sets an irreversible floor; `readOnlyHint: false` or any
   * `destructiveHint` sets a reversible floor only (a site `revert` can undo a destructive change).
   * A read with any `destructiveHint` also throws.
   */
  risk?: Risk;
  /** Ledger action name. Defaults to the tool name. */
  action?: string;
  creates?: boolean;
  /** Required for reversible tools. */
  revert?: (record: ChangeRecord) => void | Promise<void>;
  /** How long after the call the person can undo it. Sets the record's `reversibleUntil` (D48). */
  undoForMs?: Handler["undoForMs"];
  /** Site check before an undo, under its lock: `true` lets it run, a string refuses with that reason (D48). */
  canRevert?: Handler["canRevert"];
  /** Live value of the target, shaped like `after`. The ledger refuses an undo when it differs from `after`. */
  current?: Handler["current"];
  /** Per call. Validates the arguments: a throw is returned to the agent and nothing is recorded. */
  describe(args: A): Description;
  /**
   * Site-written: the record's `after`, which `execute` gets (at confirm, for an irreversible tool).
   * Default: the call's arguments. Use it to freeze what the person approves, e.g. the cart lines and
   * total at call time, so later agent changes can't slip into a pending action. Fields it sets are
   * the site's; spread the arguments first if you keep any. A throw is returned as `isError`.
   */
  after?(args: A): F;
}

/** A tool ready for `registerTool`, and what a scripted agent calls directly. */
export interface WrappedTool {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly inputSchema?: object;
  readonly outputSchema?: object;
  readonly annotations: ToolAnnotations;
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- exported API: WebMCP passes the agent's raw arguments
  execute(args?: unknown, options?: ExecuteOptions): Promise<ToolResult>;
}

export interface BridgeOptions {
  /** Used when the bridge starts a run itself. A label only, unverified. */
  actor?: Actor;
  /** Used when the bridge starts a run itself. */
  intent?: string;
  /** Ends a run the bridge started after this long with no calls. Default 45 s. */
  idleMs?: number;
}

export interface Bridge {
  wrapTool<A, F = A>(def: ToolDef<F>, opts: WrapOptions<A, F>): WrappedTool;
  /** A tool the agent calls when it is finished: ends a bridge-started run now and returns `toAgentText()`. Writes no record. */
  finishTool(def: { name: string; title?: string; description: string }): WrappedTool;
  /**
   * Offers tools to `document.modelContext` (else `navigator.modelContext`); no-op without either.
   * Never rejects: a tool that fails to register is listed in `failed` and warned about. Abort
   * `signal` to unregister every tool and retire the bridge: its tools then refuse every call.
   */
  register(tools: readonly WrappedTool[], opts?: { signal?: AbortSignal }): Promise<RegisterResult>;
  /**
   * Takes over the ledger's running run, as if this bridge had started it, when that run's actor is
   * this bridge's (kind, name and via). For a run carried to the next page with
   * the ledger's `import(records, { running: true })`: the agent's next call joins it, and if no call
   * comes, the idle timer ends it after `idleMs`, so the announcer speaks one summary for the whole
   * run. Returns whether it took the run over. No run, a finished one or another actor's: `false`,
   * and nothing changes.
   */
  resume(): boolean;
  /** Every tool this bridge has made, in order. */
  readonly tools: readonly WrappedTool[];
}

export interface RegisterResult {
  registered: string[];
  /** Rejections other than `AbortError`, e.g. a duplicate tool name. */
  failed: { name: string; reason: string }[];
}

const APPLIED = "Applied, can be undone.";
const PENDING = "Waiting for the person to confirm on the site. Do not report this as done.";
const NOTHING_CHANGED = "Nothing was changed.";
const READ_FAILED = "The read failed.";

/** A read whose `execute` returned no text. */
const READ_DONE = "Read. Nothing was changed.";
const APPLIED_DESPITE_ERROR = "The change was applied anyway; the person can undo it.";
const RETIRED = "This tool is no longer offered on this page.";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- catch clause values are unknown
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// oxlint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-runtime-typeof -- the site's result can be any JSON value; telling strings from the rest
const asText = (v: unknown): string => (typeof v === "string" ? v : (JSON.stringify(v) ?? ""));

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface Call {
  options?: ExecuteOptions;
  result?: unknown;
}

interface SiteResult {
  content: TextContent[];
  isError: boolean;
  structuredContent?: StructuredContent;
}

/** A plain JSON object (not an array or null): the only `structuredContent` passed on. */
// oxlint-disable-next-line anti-slop/no-runtime-typeof -- type guard for the site's untrusted result
const isStructured = (v: unknown): v is StructuredContent => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The site's own result as text content, a string, an MCP-style `{ content, structuredContent? }`,
 * or any JSON value.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the site's result can be any JSON value
function contentOf(v: unknown): SiteResult {
  if (v === undefined || v === null) return { content: [], isError: false };

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- reading the site's untrusted result
  if (typeof v === "object" && Array.isArray((v as { content?: unknown }).content)) {
    const r = v as { content: unknown[]; isError?: unknown; structuredContent?: unknown };

    const content = r.content.map((c) => {
      const item = c as { type?: unknown; text?: unknown };

      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- reading the site's untrusted result
      return item?.type === "text" && typeof item.text === "string"
        ? { type: "text" as const, text: item.text }
        : { type: "text" as const, text: asText(c) };
    });

    const out: SiteResult = { content, isError: r.isError === true };

    if (isStructured(r.structuredContent)) out.structuredContent = r.structuredContent;

    return out;
  }

  return { content: [{ type: "text", text: asText(v) }], isError: false };
}

const text = (...lines: string[]): TextContent[] => lines.filter(Boolean).map((t) => ({ type: "text", text: t }));
const failure = (reason: string): ToolResult => ({ content: text(reason, NOTHING_CHANGED), isError: true });

/** A result built from the site's: its `structuredContent` passed on as is, and `isError` when it said so. */
function withSite(result: ToolResult, site: SiteResult): ToolResult {
  if (site.structuredContent) result.structuredContent = site.structuredContent;

  if (site.isError) result.isError = true;

  return result;
}

type Registration = { unregister?: () => void } | undefined;

type ModelContext = {
  registerTool(tool: WrappedTool, options?: { signal?: AbortSignal }): Registration | Promise<Registration>;
  unregisterTool?(name: string): void;
};

function modelContext(): ModelContext | undefined {
  const g = globalThis as { document?: { modelContext?: ModelContext }; navigator?: { modelContext?: ModelContext } };
  const mc = g.document?.modelContext ?? g.navigator?.modelContext;

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- feature-detecting the host's API
  return typeof mc?.registerTool === "function" ? mc : undefined;
}

const RANK: Record<Risk, number> = { read: 0, reversible: 1, irreversible: 2 };

/**
 * The site's risk for a tool: explicit `risk`, else the one its own annotations imply (D53). Throws
 * when neither is set, when the annotations contradict themselves, or when `risk` would lower them.
 */
function riskFor(name: string, risk: Risk | undefined, a: ToolAnnotations | undefined, hasRevert: boolean): Risk {
  if (a?.readOnlyHint === true && (a.destructiveHint === true || a.consequentialHint === true)) {
    const other = a.consequentialHint === true ? "consequentialHint" : "destructiveHint";
    throw new Error(`Tool "${name}": readOnlyHint: true contradicts ${other}: true. Fix the annotations.`);
  }

  if (risk === undefined) {
    const hinted =
      !!a && (a.readOnlyHint !== undefined || a.destructiveHint !== undefined || a.consequentialHint !== undefined);

    if (!hinted)
      throw new Error(
        `Tool "${name}" needs a risk, or annotations that imply one (readOnlyHint, destructiveHint, consequentialHint)`,
      );

    if (a!.readOnlyHint === true) risk = "read";
    else if (a!.destructiveHint === false && a!.consequentialHint !== true && hasRevert) return "reversible";
    else return "irreversible";
  }

  // MCP gives destructiveHint meaning only for tools that change things: on a read it says it isn't one.
  if (risk === "read" && a?.destructiveHint !== undefined) {
    throw new Error(
      `Tool "${name}": risk "read" would lower destructiveHint: ${a.destructiveHint}, which only a tool that changes things carries. Fix the risk or the annotations.`,
    );
  }

  // The floor the annotations set. The site's risk may raise it, never lower it. MCP's destructive
  // means "not only additive", not "can't be undone", so with a site revert it allows reversible.
  const hint =
    a?.consequentialHint === true
      ? "consequentialHint: true"
      : a?.readOnlyHint === false
        ? "readOnlyHint: false"
        : undefined;

  const floor: Risk | undefined = a?.consequentialHint === true ? "irreversible" : hint ? "reversible" : undefined;

  if (hint && floor && RANK[risk] < RANK[floor]) {
    throw new Error(`Tool "${name}": risk "${risk}" would lower ${hint}. Fix the risk or the annotations.`);
  }

  return risk;
}

/** What the bridge offers for a tool of this risk: the site's hints, made consistent with the risk. */
function annotationsFor(risk: Risk, a: ToolAnnotations | undefined): ToolAnnotations {
  if (risk === "read") return { ...a, readOnlyHint: true };
  const out: ToolAnnotations = { ...a };

  if (out.readOnlyHint) out.readOnlyHint = false;

  if (risk === "irreversible") Object.assign(out, { consequentialHint: true, destructiveHint: true });

  return out;
}

export function webmcp(ledger: Ledger, opts: BridgeOptions = {}): Bridge {
  const actor: Actor = opts.actor ?? { kind: "agent", name: "Browser agent", via: "webmcp" };
  const intent = opts.intent ?? "Agent session";
  const idleMs = opts.idleMs ?? 45_000;
  const tools: WrappedTool[] = [];
  const names = new Set<string>();

  /** The run this bridge started, if any. Whether it is still going is always read from the ledger. */
  let owned: string | null = null;
  let inFlight = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Counts every `active` event, from this bridge or the site. A call clears the active target only
   * if nothing set it since the call did, so it never clears another call's or the site's target.
   */
  let activeSeq = 0;

  const onActive = () => {
    activeSeq++;
  };

  ledger.addEventListener("active", onActive);
  /** The agent call whose `record()` is starting. The ledger calls a reversible `apply` synchronously inside it. */
  let calling: Call | undefined;
  /** Set when the register signal aborts. A retired bridge calls nothing and records nothing. */
  let disposed = false;

  const dispose = () => {
    disposed = true;
    clearTimeout(timer);
    ledger.removeEventListener("active", onActive);
  };

  const ownsRun = () => {
    const b = ledger.batch;

    return !!b?.running && b.id === owned;
  };

  const begin = () => {
    inFlight++;
    clearTimeout(timer);

    // A confirm also ends the batch, so the ledger, not a flag here, says whether a run is going.
    if (!ledger.batch?.running) owned = ledger.startBatch(intent, actor).id;
  };

  /** Finish calls waiting for the calls in flight to settle, so no record lands after the run ends. */
  let settled: (() => void)[] = [];

  const end = () => {
    inFlight--;

    if (inFlight > 0) return;
    const waiting = settled;
    settled = [];
    waiting.forEach((resolve) => resolve());

    if (ownsRun()) idle();
  };

  /** Ends the bridge's run after `idleMs` with no calls. */
  const idle = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (ownsRun() && inFlight === 0) ledger.endBatch();
    }, idleMs);
  };

  const resume = (): boolean => {
    const b = ledger.batch;

    if (disposed || !b?.running) return false;

    if (b.actor.kind !== actor.kind || b.actor.name !== actor.name || b.actor.via !== actor.via) return false;
    owned = b.id;

    if (inFlight === 0) idle();

    return true;
  };

  const add = (t: WrappedTool) => {
    if (names.has(t.name)) throw new Error(`Tool "${t.name}" is already wrapped`);
    names.add(t.name);
    tools.push(t);

    return t;
  };

  function wrapTool<A, F = A>(def: ToolDef<F>, w: WrapOptions<A, F>): WrappedTool {
    if (names.has(def.name)) throw new Error(`Tool "${def.name}" is already wrapped`);
    const action = w.action ?? def.name;
    const risk = riskFor(def.name, w.risk, def.annotations, !!w.revert);
    // wrapTool refuses a duplicate name, so this warns once per tool.
    if (risk === "reversible" && !w.canRevert && !w.current)
      console.warn(
        `@ashiato/webmcp: tool "${def.name}" can be undone but has no current or canRevert, so an undo can overwrite the person's later edits.`,
      );
    ledger.register(action, {
      risk,
      creates: w.creates,
      revert: w.revert,
      undoForMs: w.undoForMs,
      canRevert: w.canRevert,
      current: w.current,
      // Agent time (reversible, status "applied"): the call's options, and its result kept for the agent.
      // Confirm time (irreversible): the same arguments, no options; the result has no one to go to.
      apply: async (record: ChangeRecord) => {
        const call = record.status === "applied" ? calling : undefined;
        calling = undefined;
        // Awaited, so a rejected or timed-out server call fails the step: at confirm the record becomes failed.
        const result = await def.execute(record.after as F, { ...call?.options, record });

        if (call) call.result = result;
      },
    });

    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- implements the exported `WrappedTool.execute`
    const execute = async (args?: unknown, options?: ExecuteOptions): Promise<ToolResult> => {
      if (disposed) return failure(RETIRED);
      let d: Description;
      let after: unknown;

      try {
        d = w.describe(args as A);
        after = w.after ? w.after(args as A) : (args ?? null);

        // oxlint-disable-next-line anti-slop/no-runtime-typeof -- validating the site's `describe` result
        if (!d || typeof d.summary !== "string" || !d.target) throw new Error("This call could not be described.");
      } catch (e) {
        return failure(message(e));
      }

      const input: RecordInput = { action, target: d.target, after, summary: d.summary };

      if (d.before !== undefined) input.before = d.before;

      if (d.beforeText !== undefined) input.beforeText = d.beforeText;

      if (d.afterText !== undefined) input.afterText = d.afterText;

      if (d.flag) input.flag = d.flag;

      if (d.expiresAt !== undefined) input.expiresAt = d.expiresAt;

      if (d.refs) input.refs = d.refs;

      const target = { id: d.target.id, label: d.target.label };

      try {
        begin();
      } catch (e) {
        inFlight--;

        return failure(message(e));
      }

      ledger.setActive(target);
      const mine = activeSeq;

      try {
        const call: Call = { options };
        let pending: Promise<ChangeRecord>;
        calling = call;

        try {
          pending = ledger.record(input);
        } finally {
          calling = undefined;
        }

        let r: ChangeRecord;

        try {
          r = await pending;
        } catch (e) {
          return failure(message(e));
        }

        if (r.status === "done") {
          let site: SiteResult;

          try {
            site = contentOf(await def.execute(after as F, { ...options, record: r }));
          } catch (e) {
            return { content: text(message(e), READ_FAILED), isError: true };
          }

          return withSite({ content: site.content.length ? site.content : text(READ_DONE) }, site);
        }

        if (r.status === "applied") {
          const site = contentOf(call.result);

          // The site reported a problem but didn't throw, so the ledger applied it. Say exactly that.
          return withSite(
            { content: [...site.content, ...text(site.isError ? APPLIED_DESPITE_ERROR : APPLIED)] },
            site,
          );
        }

        return { content: text(PENDING) };
      } finally {
        if (activeSeq === mine) ledger.setActive(null);
        end();
      }
    };

    const annotations = annotationsFor(risk, def.annotations);

    const tool: Mutable<WrappedTool> = {
      name: def.name,
      description: def.description,
      annotations,
      execute,
    };

    if (def.title !== undefined) tool.title = def.title;

    if (def.inputSchema !== undefined) tool.inputSchema = def.inputSchema;

    if (def.outputSchema !== undefined) tool.outputSchema = def.outputSchema;

    return add(Object.freeze(tool));
  }

  function finishTool(def: { name: string; title?: string; description: string }): WrappedTool {
    return add(
      Object.freeze({
        ...def,
        inputSchema: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: async (): Promise<ToolResult> => {
          if (disposed) return failure(RETIRED);

          if (inFlight > 0) await new Promise<void>((resolve) => settled.push(resolve));

          if (ownsRun()) {
            clearTimeout(timer);
            ledger.endBatch();
          }

          return { content: text(ledger.toAgentText()) };
        },
      }),
    );
  }

  async function register(list: readonly WrappedTool[], o: { signal?: AbortSignal } = {}): Promise<RegisterResult> {
    const result: RegisterResult = { registered: [], failed: [] };
    const mc = modelContext();
    const { signal } = o;

    // Aborting retires the bridge: a tool an agent still holds refuses instead of changing the site.
    if (signal?.aborted) {
      dispose();

      return result;
    }

    signal?.addEventListener("abort", dispose, { once: true });

    if (!mc) return result;

    const settled = await Promise.allSettled(
      list.map(async (t) => {
        const handle = await mc.registerTool(t, signal ? { signal } : undefined);

        result.registered.push(t.name);

        if (!signal) return;

        // The 2026-11 draft unregisters on abort by itself; older builds and polyfills need a call.
        const unregister = () => {
          try {
            // oxlint-disable-next-line anti-slop/no-runtime-typeof -- feature-detecting the host's API
            if (typeof handle?.unregister === "function") handle.unregister();
            else mc.unregisterTool?.(t.name);
          } catch {
            /* already gone */
          }
        };

        // Aborted while registration was still settling: the listener below would never fire.
        if (signal.aborted) unregister();
        else signal.addEventListener("abort", unregister, { once: true });
      }),
    );

    settled.forEach((s, i) => {
      if (s.status === "fulfilled") return;
      const e = s.reason as { name?: unknown } | undefined;

      // Aborted before registration settled: that is the site unregistering, not a failure.
      if (e?.name === "AbortError") return;
      const name = list[i]!.name;
      const reason = message(s.reason);
      result.failed.push({ name, reason });
      console.warn(`@ashiato/webmcp: could not register tool "${name}": ${reason}`);
    });

    return result;
  }

  return Object.freeze({
    wrapTool,
    finishTool,
    register,
    resume,
    get tools() {
      return tools.slice();
    },
  });
}
