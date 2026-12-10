import { Ledger } from "@ashiato/core";
import type { Batch, ChangeRecord, Summary } from "@ashiato/core";
import { DEFAULT_REVIEW_TEXT, connect, defaultHumanText } from "@ashiato/elements";
import type { HumanDetail, HumanKind } from "@ashiato/elements";
import { webmcp } from "@ashiato/webmcp";
import type { Description, ExecuteOptions, ToolAnnotations, WrappedTool } from "@ashiato/webmcp";
import {
  cartText,
  changedText,
  describeChange,
  itemName,
  namesFromText,
  readCart,
  readWanted,
  keptText,
  restoreLines,
  sameCart,
  shortfall,
  standIns,
  asksFor,
  picksFor,
  undoneText,
  unavailableFromText,
} from "./cart.js";
import type { CartLine, UpdateLine } from "./cart.js";
import { field, isCartLines, isObject, isText } from "./parse.js";
import type { Json } from "./parse.js";

/**
 * Ashiato on a Shopify storefront, loaded by the app embed (`blocks/ashiato.liquid`).
 *
 * Shopify registers its own WebMCP tools on every Liquid storefront. The embed's inline hook
 * replaces `modelContext.registerTool` before Shopify's module script runs and queues each tool.
 * This bundle wraps the tools it knows with `@ashiato/webmcp` (reads as `read`, cart tools as
 * `reversible` with an undo through `Shopify.actions.updateCart`) and registers the wrapped tool in
 * Shopify's place. Unknown tools pass through unwrapped and are listed in `hook.passed`.
 */

/**
 * A WebMCP tool as Shopify hands it to `registerTool`. WebMCP passes JSON both ways: the agent's
 * arguments in, a JSON-serializable result out (as a value or as JSON text).
 */
interface ShopifyTool {
  name: string;
  title?: string;
  description: string;
  inputSchema?: object;
  outputSchema?: object;
  annotations?: ToolAnnotations;
  execute(args: Json, options?: ExecuteOptions): Json | Promise<Json>;
}

/** What the page offers `registerTool`: a wrapped tool, or Shopify's own passed through. */
type Offered = WrappedTool | ShopifyTool;

/** `registerTool`'s second argument (WebMCP: `{ signal, exposedTo }`), passed to Shopify's as is. */
interface RegisterOptions {
  signal?: AbortSignal;
}

/** A `registerTool` call the inline hook held until this bundle loaded. */
interface Pending {
  tool: ShopifyTool;
  options?: RegisterOptions;
  resolve(registered: Promise<void> | void): void;
  reject(reason: Error): void;
}

/** Set by the inline hook in `blocks/ashiato.liquid`. */
interface Hook {
  orig(tool: Offered, options?: RegisterOptions): Promise<void> | void;
  queue: Pending[];
  seen: string[];
  passed: string[];
  /** Tools already registered when the hook ran: Shopify went first, so none were wrapped. */
  late: string[];
  failed?: boolean;
  wrap?(tool: ShopifyTool): Offered;
}

/** Shopify's storefront actions. Both return the cart as JSON (`{ cart }`, plus `userErrors` on update). */
interface ShopifyActions {
  getCart(): Promise<Json>;
  updateCart(payload: { lines: UpdateLine[] }): Promise<Json>;
}

/** The read-only view of the run that `run7.ts` and the spike read. */
interface Inspect {
  seen(): string[];
  passed(): string[];
  late(): string[];
  wrapped(): string[];
  records(): ChangeRecord[];
  cart(): Promise<CartLine[] | string>;
}

declare global {
  /** Shopify's storefront global; `actions` loads as a module script, maybe after this bundle. */
  var Shopify: { actions?: ShopifyActions } | undefined;
  var ashiato: Inspect | undefined;

  interface Document {
    modelContext?: { __ashiato?: Hook };
  }

  interface Navigator {
    modelContext?: { __ashiato?: Hook };
  }
}

const actions = (): ShopifyActions | undefined => globalThis.Shopify?.actions;

const hook: Hook | undefined = document.modelContext?.__ashiato ?? navigator.modelContext?.__ashiato;

/** Read-only tools, with the site's words for each call. Names from shopify.dev/docs/api/web-mcp. */
const READS = new Map([
  ["search_catalog", "Searched the store"],
  ["get_cart", "Read the cart"],
  ["ask_business", "Asked about the store"],
  ["get_ucp_profile", "Read the store's agent profile"],
]);

/**
 * Tools that only look, but can also move the browser (`navigate: true`; `show_variant`, checkout and
 * the order history always).
 * Shopify marks them `readOnlyHint: false` for that, and the bridge won't call such a tool a read
 * (run 7 R6). Moving the browser changes nothing the person owns, and the page (with its ledger) goes
 * with it, so the site records them as lookups. The agent still sees Shopify's own annotations.
 */
const BROWSE = new Map<string, (args: Json) => string>([
  // Shopify moves the page only with a collection handle; without one it lists collections and stays.
  [
    "browse_store",
    (a) => (navigates(a, "navigate") && has(a, "collection") ? "Opened a collection page" : "Browsed the store"),
  ],
  ["get_product", (a) => (navigates(a, "catalog.navigate") ? "Opened a product page" : "Looked at a product")],
  [
    "show_variant",
    (a) => {
      // A lookup is recorded before the call; Shopify refuses this without moving the page.
      if (!has(a, "catalog.variant_id") && !has(a, "catalog.selected_options"))
        throw new Error("Provide either catalog.variant_id or catalog.selected_options.");

      return "Opened a product option's page";
    },
  ],
  // These two only move the browser, and take no arguments. Checkout places no order: the person pays
  // on Shopify's own checkout page, where Shopify asks them to confirm (D56, D57).
  [
    "proceed_to_checkout",
    () => {
      // A lookup is recorded before the call, and Shopify refuses an empty cart without moving the page.
      // Refuse first, so no record says checkout opened when it didn't.
      if (cart && !cart.some((l) => l.quantity > 0)) throw new Error("Cart is empty. Add items before checking out.");

      return "Opened checkout";
    },
  ],
  ["manage_orders", () => "Opened the order history page"],
]);

/** True when the call's flag at `path` (e.g. `catalog.navigate`) is `true`. */
const navigates = (args: Json, path: string) => field(args, path) === true;

/** True when the call gives a value at `path`. */
const has = (args: Json, path: string) => {
  const v = field(args, path);

  return v !== undefined && v !== null && v !== "";
};

/** Cart tools: each sets the cart, so each is undone by writing the cart from before back. */
const CART = new Set(["create_cart", "update_cart", "cancel_cart"]);

const CART_TARGET = { id: "cart", label: "Cart" };

const ledger = new Ledger({ stepTimeoutMs: 15_000 });

/**
 * How long the agent may be quiet before its run ends and the announcer speaks the one summary. The
 * bridge's default (45 s) meant a person who acted sooner never heard it (run 7 R3). A model's pause
 * between tool calls is usually shorter than this; a longer one starts a new run.
 */
const IDLE_MS = 20_000;

const bridge = webmcp(ledger, {
  actor: { kind: "agent", name: "Your assistant", via: "webmcp" },
  // The site never sees what the person asked for, so the panel shows no intent line (the bridge's
  // default, "Agent session", read as jargon on Pawprints).
  intent: "",
  idleMs: IDLE_MS,
});

/** Agent tool calls still running. The site never ends a run under one. */
let agentCalls = 0;

/** Counts the agent's calls in flight around a wrapped tool. */
function counted(w: WrappedTool): WrappedTool {
  return {
    ...w,
    // The agent's call passes through untouched: the wrapped tool reads it.
    async execute(...call: Parameters<WrappedTool["execute"]>) {
      // The agent's first call here: the last page's run goes in first, or it never can.
      restore();
      agentCalls++;

      try {
        return await w.execute(...call);
      } finally {
        agentCalls--;
      }
    },
  };
}

/**
 * The person acted in the panel (a click, or their first undo or keep): end the agent's run now, so
 * the announcer speaks the run's summary before the person's own action (run 7 R3). Never while an
 * agent call is running. If the agent carries on, its next call starts a new run.
 */
function personTakesOver() {
  if (agentCalls === 0 && ledger.batch?.running) ledger.endBatch();
}

/** The cart as last read. `describe` is synchronous, so the `before` comes from here. */
let cart: CartLine[] | null = null;

/** The cart right after each agent change, by record id: an undo runs only while the cart still matches. */
const afterCart = new Map<string, CartLine[]>();

/**
 * Every Shopify page change is a full page load, and the ledger lives in the page. Without this, an
 * agent that moves the browser after a cart change left the cart changed and the new page's panel
 * empty, with no undo (run 7 R8). The run's records and the cart after each change are kept in this
 * tab's sessionStorage and loaded into the next page's ledger.
 */
const CARRY_KEY = "ashiato:shopify:run";

/** A stored run older than this is the past, not the run the person is in. */
const CARRY_MS = 30 * 60_000;

interface Carried {
  at: number;
  records: ChangeRecord[];
  afterCart: [string, CartLine[]][];
  /** The agent's run was still going when this page left: the next page carries it on. */
  running?: boolean;
  /** Item names the site learned, so the next page names new items too (run 7 R4). */
  names?: [string, string][];
  /** The running run's out-of-stock items and searches (run 7 R10). */
  missed?: string[];
  queries?: string[];
  /** Short pinned labels for flagged changes, by flag reason. */
  pins?: [string, string][];
}

/**
 * What a flagged change says where it's pinned, by its flag reason: just the swap ("Chicken Training
 * Treats in place of Salmon Training Treats"). The row below already gives the summary and the reason.
 */
const pins = new Map<string, string>();

/** `undefined` until the stored run is loaded, or found missing, stale or unusable. */
let carried: Carried | null | undefined;

function readCarried(): Carried | null {
  try {
    // SAFETY: only this bundle writes the key; the lists are checked below, and import() checks each record.
    const c = JSON.parse(sessionStorage.getItem(CARRY_KEY) ?? "null") as Carried | null;

    return c &&
      Date.now() - c.at < CARRY_MS &&
      Array.isArray(c.records) &&
      Array.isArray(c.afterCart) &&
      c.records.length
      ? c
      : null;
  } catch {
    return null;
  }
}

/** Saves the run for the next page. Full records: the `before` is what makes them undoable. */
function carry() {
  const records = ledger.export({ redact: (r) => r });

  try {
    if (!records.length) return sessionStorage.removeItem(CARRY_KEY);

    const keep = records.flatMap((r) => (afterCart.has(r.id) ? [[r.id, afterCart.get(r.id)!] as const] : []));
    sessionStorage.setItem(
      CARRY_KEY,
      JSON.stringify({
        at: Date.now(),
        records,
        afterCart: keep,
        running: ledger.batch?.running === true,
        names: [...names],
        missed,
        queries,
        pins: [...pins],
      }),
    );
  } catch {
    /* storage full or blocked: this page still works, the next one starts empty */
  }
}

/**
 * Loads the stored run into this page's ledger, once every action it names is registered and before
 * the agent's first call here, as the same run if it was still going.
 */
function restore() {
  if (carried !== undefined) return;

  const c = readCarried();

  if (!c || ledger.current().length || ledger.batch) {
    carried = null;

    return;
  }

  if (!c.records.every((r) => wrapped.has(r.action))) return;

  try {
    // A run still going comes back running, and the bridge takes it over: the agent's next call joins
    // it instead of starting a run that would hide these rows, and the idle timer ends it with one
    // summary for both pages (run 7 R8).
    ledger.import(c.records, { running: c.running === true });

    if (c.running) bridge.resume();

    for (const [id, lines] of c.afterCart) afterCart.set(id, lines);

    for (const [id, name] of c.names ?? []) if (!names.has(id)) names.set(id, name);

    for (const [reason, label] of c.pins ?? []) pins.set(reason, label);

    if (c.running) {
      missed = c.missed ?? [];
      queries = c.queries ?? [];
    }

    // import() fires no events: a panel already on the page draws the loaded run only when asked.
    document.querySelector<HTMLElement & { refresh?(): void }>("ashi-review")?.refresh?.();
    syncPanel();

    carried = c;
  } catch (e) {
    console.warn("[ashiato] Couldn't load the agent's changes from the last page.", e);
    carried = null;
  }
}

/** Shopify's latest definition per tool name, in case it registers a tool again. */
const latest = new Map<string, ShopifyTool>();

const wrapped = new Map<string, WrappedTool>();

/** Variant names the site has seen (cart lines, catalog results), so new items are named (run 7 R4). */
const names = new Map<string, string>();

const nameOf = (merchandiseId: string) => names.get(merchandiseId);

/**
 * The store's latest refusal in this run: the items it didn't add, and every item that call asked for.
 * The agent's next call that adds something else is its stand-in, which the site flags for a look.
 */
let refused: { missing: string[]; asked: Set<string> } | null = null;

/**
 * Items the agent looked for in this run that came back out of stock: a product it opened, or one it
 * searched for by name. A careful agent never asks the cart for them, so the store never refuses, and
 * its swap would otherwise read as a plain add (run 7 R10).
 */
let missed: string[] = [];

/** The agent's searches in this run: an add it searched for by name is what the shopper asked for. */
let queries: string[] = [];

/** Notes the run's searches and the out-of-stock items they found. Never changes the result. */
function learnStock(name: string, args: Json, result: Json) {
  try {
    const q = name === "search_catalog" ? (field(args, "catalog.query") ?? field(args, "query")) : undefined;
    const query = isText(q) ? q : undefined;

    if (query) queries.push(query);

    for (const u of unavailableFromText(textOf(result)))
      if ((u.looked || (query && asksFor(query, u.title))) && !missed.includes(u.title)) missed.push(u.title);
  } catch {
    /* a result the site can't read */
  }
}

/** "a", "a and b", "a, b and c". */
function and(items: string[]): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** Text of a tool result. */
function textOf(result: Json): string {
  const r = parsed(result);

  if (isText(r)) return r;

  const content = field(r, "content");

  return Array.isArray(content) ? content.map((c) => contentText(c) ?? "").join("\n") : "";
}

/** One content block's text, if it has any. */
function contentText(c: Json | undefined): string | undefined {
  const text = field(c, "text");

  return isText(text) ? text : undefined;
}

/** Keeps the names a catalog result lists. Never changes the result. */
function learnNames(result: Json) {
  try {
    for (const [id, name] of namesFromText(textOf(result))) names.set(id, name);
  } catch {
    /* a result the site can't read names from */
  }
}

/** A tool result as a value: Shopify's tools may hand it back as JSON text. */
function parsed(v: Json): Json {
  if (!isText(v)) return v;

  try {
    // SAFETY: JSON.parse returns JSON values only.
    return JSON.parse(v) as Json;
  } catch {
    return v;
  }
}

/**
 * Reads the cart now. Shopify's own `get_cart` tool is the source: its `structuredContent.line_items`
 * carry each line's variant id and title, which `Shopify.actions.getCart()` leaves out (spike S3).
 * Called directly as the site, not through the agent's tool.
 */
async function readNow(): Promise<CartLine[]> {
  const tool = latest.get("get_cart");

  if (tool) {
    const r = parsed(await tool.execute({}, {}));
    const lines = readCart(field(r, "structuredContent"));

    if (lines) {
      cart = lines;

      for (const l of lines) names.set(l.merchandiseId, l.title);

      return lines;
    }
  }

  const a = actions();

  if (!a) throw new Error("Shopify's cart actions aren't ready on this page.");

  const raw = await a.getCart();

  // A new visitor has no cart yet: `{ cart: null }` is an empty cart, not an unread one. So is a cart
  // whose only lines are at quantity 0 (an out-of-stock add, or one put back): its nodes carry no
  // variant, and Shopify's get_cart calls it empty.
  const c = field(raw, "cart");

  if (c === null || field(c, "totalQuantity") === 0) {
    cart = [];

    return cart;
  }

  const lines = readCart(raw);

  if (!lines) throw new Error("Couldn't read the cart.");

  cart = lines;

  return lines;
}

/** A tool result that says it failed: `{ isError: true }` or Shopify's `userErrors`. */
function failed(result: Json): string | undefined {
  if (!isObject(result)) return undefined;

  if (result.isError === true) {
    const content = result.content;
    const text = Array.isArray(content) ? content.map((c) => contentText(c) ?? "").join(" ") : "";

    return text || "The store refused the change.";
  }

  if (Array.isArray(result.userErrors) && result.userErrors.length) return "The store refused the change.";

  return undefined;
}

/** Calls Shopify's own tool. `record` is Ashiato's and stays out of Shopify's options. */
function callShopify(name: string, args: Json, options: ExecuteOptions & { record?: ChangeRecord }) {
  const { record: _record, ...rest } = options;
  const tool = latest.get(name);

  if (!tool) throw new Error("This tool is no longer offered on this page.");

  return tool.execute(args, rest);
}

function describeCart(name: string, args: Json): Description {
  if (!cart) throw new Error("The cart hasn't loaded yet. Try again in a moment.");

  const before = cart.map((l) => ({ ...l }));
  const wanted = name === "cancel_cart" ? [] : readWanted(args);

  if (!wanted) return { target: CART_TARGET, before, summary: "Changed your cart", beforeText: cartText(before) };

  // Only the lines that change (run 7 R5); the whole cart when the call changes nothing.
  const text = changedText(before, wanted, nameOf) ?? { beforeText: cartText(before) };
  const d: Description = { target: CART_TARGET, before, summary: describeChange(before, wanted, nameOf), ...text };
  const swaps = refused ? standIns(before, wanted, refused.asked) : [];

  // A swap is the agent's judgment call, so the site flags it. The words state only what the site
  // saw: the store refused one item, and this call adds another.
  const list = (ids: string[]) => ids.map((id) => itemName(id, before, nameOf)).join(", ");

  if (refused && swaps.length) {
    d.flag = {
      reason: `The store couldn't add ${list(refused.missing)}. Your assistant added ${list(swaps)} instead.`,
    };
    pins.set(d.flag.reason, `${list(swaps)} in place of ${list(refused.missing)}`);
  } else if (missed.length) {
    // The store refused nothing: the agent saw the item was out of stock and picked something else.
    // The words state only what the site saw, not why the agent chose.
    const picks = picksFor(before, wanted, queries, nameOf).map((id) => itemName(id, before, nameOf));
    const one = missed.length === 1;

    if (picks.length) {
      d.flag = {
        reason: `${and(missed)} ${one ? "was" : "were"} out of stock. Your assistant added ${and(picks)}.`,
      };
      pins.set(d.flag.reason, `${and(picks)} in place of ${and(missed)}`);
    }
  }

  return d;
}

function wrap(tool: ShopifyTool): Offered {
  latest.set(tool.name, tool);

  const done = wrapped.get(tool.name);

  if (done) return done;

  const def = {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
    annotations: tool.annotations,
  };

  try {
    const read = READS.get(tool.name);

    if (read !== undefined) {
      const w = bridge.wrapTool<Json>(
        {
          ...def,
          async execute(args, o) {
            const result = await callShopify(tool.name, args, o);
            learnNames(result);
            learnStock(tool.name, args, result);

            return result;
          },
        },
        { risk: "read", describe: () => ({ target: { id: `shopify:${tool.name}`, label: read }, summary: read }) },
      );

      const c = counted(w);
      wrapped.set(tool.name, c);

      return c;
    }

    const browse = BROWSE.get(tool.name);

    if (browse) {
      // The bridge checks risk against annotations; leave out the `readOnlyHint: false` that is only
      // about navigation, then hand the agent Shopify's annotations as they were.
      const { readOnlyHint: _nav, ...rest } = tool.annotations ?? {};

      const w = bridge.wrapTool<Json>(
        {
          ...def,
          annotations: rest,
          async execute(args, o) {
            const result = await callShopify(tool.name, args, o);
            learnNames(result);
            learnStock(tool.name, args, result);

            return result;
          },
        },
        {
          risk: "read",
          describe: (args) => {
            const words = browse(args);

            return { target: { id: `shopify:${tool.name}`, label: words }, summary: words };
          },
        },
      );

      const c = counted({ ...w, annotations: tool.annotations ?? w.annotations });
      wrapped.set(tool.name, c);

      return c;
    }

    if (CART.has(tool.name)) {
      const w = bridge.wrapTool<Json>(
        {
          ...def,
          async execute(args, o) {
            const before = o.record.before;

            if (!isCartLines(before)) throw new Error("This call could not be described.");

            // `before` came from the cached cart. If the person changed the cart since, the record would
            // undo to the wrong cart: refuse, store nothing, and let the agent read the cart again.
            if (!sameCart(await readNow(), before))
              throw new Error("The cart changed just now. Read it again and retry.");

            const result = await callShopify(tool.name, args, o);
            const why = failed(parsed(result));

            // Throwing stores nothing: Shopify refused, so there is no change to show or undo.
            if (why) throw new Error(why);

            const after = await readNow();
            const wanted = tool.name === "cancel_cart" ? [] : readWanted(args);
            const missing = wanted ? shortfall(after, wanted) : [];

            // Shopify said it worked but left some lines out (an out-of-stock item at quantity 0). The
            // record's words come from the call, so keeping it would overstate the change (run 7 R2).
            // Put the cart back and refuse: nothing is stored, and the agent is told what didn't fit.
            if (missing.length) {
              const list = missing.map((id) => itemName(id, after, nameOf)).join(", ");
              const lines = restoreLines(after, before);
              const a = actions();

              if (lines.length && a) await a.updateCart({ lines }).catch(() => undefined);

              const now = await readNow();

              if (sameCart(now, before)) {
                refused = { missing, asked: new Set(wanted?.map((l) => l.merchandiseId)) };

                throw new Error(
                  `The store didn't add ${list} (out of stock, or not in that quantity), so the cart was put back as it was. Call again without ${missing.length === 1 ? "it" : "them"}, or with a substitute.`,
                );
              }

              // Couldn't put it back: keep the record so the person can still undo it, and say what's missing.
              afterCart.set(o.record.id, now);

              return { content: [{ type: "text", text: `${textOf(result)}\nNot added: ${list}.` }] };
            }

            afterCart.set(o.record.id, after);

            // The stand-in is on the record now; later adds are the agent's own picks.
            if (o.record.flag) {
              refused = null;
              missed = [];
            }

            return result;
          },
        },
        {
          risk: "reversible",
          describe: (args) => describeCart(tool.name, args),
          async canRevert(record) {
            const after = afterCart.get(record.id);

            if (!after) return "This change can't be undone here.";

            return sameCart(await readNow(), after) || "The cart changed since. Undo the later change first.";
          },
          async revert(record) {
            if (!isCartLines(record.before)) throw new Error("This change can't be undone here.");

            const lines = restoreLines(await readNow(), record.before);
            const a = actions();

            if (lines.length && a) {
              const why = failed(await a.updateCart({ lines }));

              if (why) throw new Error(why);
            }

            await readNow();
          },
        },
      );

      const c = counted(w);
      wrapped.set(tool.name, c);

      return c;
    }
  } catch (e) {
    console.warn(`[ashiato] Couldn't wrap ${tool.name}; passing it through.`, e);
  }

  hook?.passed.push(tool.name);

  // Unwrapped (no record), but the site still learns names from what it returns (get_product).
  return {
    ...tool,
    async execute(...call: Parameters<ShopifyTool["execute"]>) {
      const result = await tool.execute(...call);
      learnNames(result);

      return result;
    },
  };
}

/** Shopify's `shopify:cart:lines-update` event carries the update's promise. */
function hasPromise(e: Event): e is Event & { promise: Promise<Json> } {
  return "promise" in e && e.promise instanceof Promise;
}

function warn(cause: unknown) {
  console.warn("[ashiato]", cause);
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

const cartBefore = (r: ChangeRecord) => (isCartLines(r.before) ? r.before : undefined);

/** The one summary when a run ends, in the panel's words ("needs a look"). */
function batchText(s: Summary, b: Batch): string {
  const made = s.applied
    ? `${b.actor.name} made ${many(s.applied, "change", "changes")} to your cart.`
    : `${b.actor.name} made no changes.`;

  return s.flagged ? `${made} ${s.flagged} ${s.flagged === 1 ? "needs" : "need"} a look.` : made;
}

/** One line per person action, said by what happened to the cart instead of repeating the summary. */
function humanText(kind: HumanKind, record: ChangeRecord, detail: HumanDetail): string {
  const after = afterCart.get(record.id);

  if (detail.kind === "revert-all") {
    return detail.failed
      ? `Undid ${many(detail.records.length, "change", "changes")}.`
      : "Your cart is back to how it was.";
  }

  if (kind === "revert") return undoneText({ summary: record.summary, before: cartBefore(record) }, after);

  if (kind === "keep") return keptText({ summary: record.summary, before: cartBefore(record) }, after);

  return defaultHumanText(kind, record, detail);
}

/** The panel's heading: the site names the cart, the panel's own words cover everything else. */
function pinnedText(r: ChangeRecord): string {
  return (r.flag && pins.get(r.flag.reason)) ?? r.summary;
}

function panelTitle(s: Summary, b: Batch): string {
  if (b.running) return `${b.actor.name} is changing your cart`;

  return s.applied ? `${b.actor.name} changed your cart` : DEFAULT_REVIEW_TEXT.title(s, b);
}

const FOLD_KEY = "ashiato:shopify:fold";

/** The Shopify cart page (`/cart`, also under a locale such as `/fr/cart`). */
const onCartPage = /(^|\/)cart\/?$/.test(location.pathname);

function chosenFold(): "open" | "folded" | null {
  try {
    const v = localStorage.getItem(FOLD_KEY);

    return v === "open" || v === "folded" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Where the panel sits. Themes put the cart summary and Check out at the inline end, so on the cart
 * page the panel docks at the inline start, and when the person opens it, it stays small (360px, half
 * the window) so the lines they are checking stay in view. On a narrow screen an open panel is a
 * full-width sheet at the bottom; folding gives the page back.
 */
function adoptDock() {
  const sheet = new CSSStyleSheet();

  sheet.replaceSync(`
    .ashiato-shopify { overflow: visible; max-block-size: none; inset-block-end: calc(1.5rem + var(--ashiato-shopify-below, 0px)); }
    /* Shopify's own bar at the bottom (see clearShopifyBar) takes that strip; the open panel keeps clear of it too. */
    .ashiato-shopify ashi-review:not([folded])::part(panel) { max-block-size: min(80vh, calc(100vh - var(--ashiato-shopify-below, 0px) - 3rem)); }
    .ashiato-shopify[data-page="cart"] { inset-inline-end: auto; inset-inline-start: 1rem; }
    .ashiato-shopify[data-page="cart"]:has(ashi-review:not([folded])) { max-inline-size: min(360px, calc(100vw - 2rem)); }
    .ashiato-shopify[data-page="cart"] ashi-review:not([folded])::part(panel) { max-block-size: 50vh; }
    /* A theme drawer (Horizon's cart drawer: a non-modal <dialog open> at the inline end) takes that
       side, so the panel moves to the other one (run 8 B). */
    body:has(dialog[open]) .ashiato-shopify { inset-inline-end: auto; inset-inline-start: 1rem; }
    @media (max-width: 749px) {
      /* The cart page's rule above is more specific, so it is named here too (a 375px phone got 343px). */
      .ashiato-shopify:has(ashi-review:not([folded])),
      .ashiato-shopify[data-page="cart"]:has(ashi-review:not([folded])) { inset-inline: 0; inset-block-end: var(--ashiato-shopify-below, 0px); max-inline-size: none; }
      /* A drawer fills a phone: the panel steps aside until it closes. */
      body:has(dialog[open]) .ashiato-shopify { display: none; }
    }
  `);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  clearShopifyBar();
}

/**
 * Shopify's preview bar (shown on a password-protected or previewed store, never to a shopper on a
 * live one) is a fixed strip at the bottom of the window, 68px tall, drawn over the page. The folded
 * panel sat under it (run 8 E). Its height goes into `--ashiato-shopify-below`, kept current as the
 * bar appears, changes size or goes away.
 */
function clearShopifyBar() {
  const root = document.documentElement;
  let bar: Element | null = null;

  const sizes = new ResizeObserver(() => {
    const h = bar?.isConnected ? Math.round(bar.getBoundingClientRect().height) : 0;

    if (h) root.style.setProperty("--ashiato-shopify-below", `${h}px`);
    else root.style.removeProperty("--ashiato-shopify-below");
  });

  const find = () => {
    const now = document.getElementById("PBarNextFrameWrapper");

    if (now === bar) return;

    if (bar) sizes.unobserve(bar);
    bar = now;

    if (bar) sizes.observe(bar);
    else root.style.removeProperty("--ashiato-shopify-below");
  };

  find();
  new MutationObserver(find).observe(document.body, { childList: true });
}

/**
 * Nothing to show until the agent has done something: a run on this page, or one carried from the
 * last page. `import()` fires no events, so `restore()` calls this too (the cart page hid the
 * carried run before it did).
 */
function syncPanel() {
  const aside = document.querySelector<HTMLElement>("aside.ashiato-shopify");

  if (aside) aside.hidden = !ledger.batch && ledger.current().length === 0;
}

function mount() {
  const body = document.body;

  if (!body.querySelector("ashi-announcer")) body.append(document.createElement("ashi-announcer"));

  if (!body.querySelector("ashi-review")) {
    const aside = document.createElement("aside");
    aside.className = "ashiato-shopify";
    aside.setAttribute("aria-label", "Your assistant's changes");
    const review = document.createElement("ashi-review");
    review.setAttribute("collapsible", "");

    // Folded unless the person opened it. On the cart page it always starts folded: the open panel
    // would cover the lines they are checking (Check out sits in the other column).
    if (onCartPage || chosenFold() !== "open") review.setAttribute("folded", "");
    aside.dataset.page = onCartPage ? "cart" : "other";
    aside.append(review);
    adoptDock();

    ledger.addEventListener("batchstart", syncPanel);
    ledger.addEventListener("change", syncPanel);

    // The person's choice sticks. An agent's change never moves it.
    review.addEventListener("ashi-review-fold", (e) => {
      // SAFETY: ashi-review dispatches ashi-review-fold only as a CustomEvent with { folded }.
      const { folded } = (e as CustomEvent<{ folded: boolean }>).detail;

      try {
        localStorage.setItem(FOLD_KEY, folded ? "folded" : "open");
      } catch {
        /* storage is off: the choice lasts this page */
      }
    });

    // At run end, open it only when something needs the person, and only if they haven't chosen yet.
    ledger.addEventListener("batchend", () => {
      const s = ledger.summary();

      if (!onCartPage && chosenFold() === null && (s.flagged || s.pending || s.failed))
        review.removeAttribute("folded");
    });

    // After the click has done its work (the panel handles it first): ending the run earlier, on
    // pointerdown or focusin, redraws the panel mid-click and the click is lost (both tried on Pawprints).
    aside.addEventListener("click", () => setTimeout(personTakesOver, 0));

    body.append(aside);
    syncPanel();
  }

  connect(ledger, {
    announce: { batch: batchText, human: humanText },
    review: { title: panelTitle, pinned: pinnedText },
  });

  // Whatever path the person took (a click that didn't focus, another surface): their first action ends the run.
  ledger.addEventListener("human", personTakesOver);

  ledger.addEventListener("change", carry);
  ledger.addEventListener("batchend", carry);

  // A refusal or an out-of-stock search belongs to its run: a later run's adds are not stand-ins for it.
  ledger.addEventListener("batchend", () => {
    refused = null;
    missed = [];
    queries = [];
  });

  // Keep the cached cart current after the person's own changes too (fires before the update; wait for it).
  document.addEventListener("shopify:cart:lines-update", (e) => {
    if (hasPromise(e)) void e.promise.then(readNow, readNow).catch(() => undefined);
  });

  // Shopify's actions load as a module script and may be ready only after this runs.
  readNow().catch(() => {
    window.addEventListener("load", () => void readNow().catch(warn), { once: true });
  });
}

if (hook && !hook.failed) {
  hook.wrap = (tool) => {
    const w = wrap(tool);
    restore();

    return w;
  };

  for (const p of hook.queue.splice(0)) {
    try {
      p.resolve(hook.orig(wrap(p.tool), p.options));
    } catch (e) {
      p.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  restore();
} else {
  console.warn("[ashiato] No WebMCP hook on this page: agent changes won't be recorded.");
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
else mount();

/**
 * For the spike and the run's log only: what was seen, wrapped and passed through, and the redacted
 * records. Read-only; the ledger itself is not exposed.
 */
globalThis.ashiato = Object.freeze({
  seen: () => [...(hook?.seen ?? [])],
  passed: () => [...(hook?.passed ?? [])],
  late: () => [...(hook?.late ?? [])],
  wrapped: () => [...wrapped.keys()],
  records: () => ledger.export(),
  cart: async () => {
    try {
      return await readNow();
    } catch (e) {
      return `error: ${e instanceof Error ? e.message : String(e)}`;
    }
  },
});
