import type { ChangeRecord, Target } from "@ashiato/core";
import type { Bridge, Description, WrappedTool } from "@ashiato/webmcp";

/**
 * The grocery store's WebMCP tools. The site writes every word the person reads (`describe`), sets
 * each tool's risk, and owns the change (`execute`) and its undo (`revert`). The agent only supplies
 * arguments. The bridge offers no confirm, decline, undo or keep tool.
 */

export type Product = { name: string; price: number; unit: string };

export type Line = { sku: string; qty: number };

/** One line of an order, with the name and unit price it had when the order was prepared. */
export type OrderLine = Line & { name: string; price: number };

/** The parts of the site's cart the tools use. */
export interface Store {
  product(sku: string): Product | undefined;
  line(sku: string): Line | undefined;
  lines(): readonly Line[];
  add(line: Line): void;
  remove(sku: string): void;
  setQty(sku: string, qty: number): void;
  /** Runs only when the person confirms. `record.id` ties the server call to their verified approval. */
  placeOrder(order: OrderAfter, record: ChangeRecord): Promise<void>;
  pastOrders(limit: number): string;
  inStock(sku: string): boolean;
}

type AddArgs = { sku: string; qty: number };

type SubstituteArgs = { want: string; use: string; qty: number };

type RemoveArgs = { sku: string };

type OrderArgs = { delivery: string };

/** What the person approves for a pending order, frozen from the cart when the agent calls place_order. */
export type OrderAfter = { delivery: string; lines: OrderLine[]; total: number };

const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * A pending order's lines as text, for the site's confirm step's list. Read only from the frozen order, so the
 * person sees exactly what the passkey covers, never the live cart or catalog. A line without a name,
 * quantity or price throws, so the confirm step shows the order can't be confirmed here instead of "undefined ($NaN)".
 */
export const orderItems = (o: Pick<OrderAfter, "lines">): string[] =>
  o.lines.map((l) => {
    if (typeof l?.name !== "string" || !Number.isFinite(l.price) || !Number.isFinite(l.qty))
      throw new Error("An order line has no name, quantity or price.");

    return `${l.qty} × ${l.name} (${money(l.price * l.qty)})`;
  });

/** The order's count and total, for the confirm step's summary. The lines are `orderItems`. */
export function orderText(o: Pick<OrderAfter, "lines" | "total">): string {
  const n = o.lines.reduce((t, l) => t + l.qty, 0);

  return `${n} item${n === 1 ? "" : "s"}. Total ${money(o.total)}`;
}

const DELIVERY = ["sat-9-11"];

/** The delivery slot in words, for the waiting order's row. */
const SLOT: Record<string, string> = { "sat-9-11": "Saturday 9–11" };
const sku = { type: "string", description: 'Product id, for example "sourdough" or "oat-milk".' };
const qty = { type: "integer", minimum: 1, maximum: 20 };

/** A pending order can be confirmed for this long (D48): a week-old order must not be confirmed by accident. */
export const ORDER_TTL_MS = 24 * 60 * 60 * 1000;

/** A cart change can be undone for this long (D48), from the history page too. */
export const CART_UNDO_MS = 7 * 24 * 60 * 60 * 1000;

export interface ToolOptions {
  /**
   * Site text added to the end of a tool's result when it returns one (e.g. that the person's undo
   * cancelled the pending order, D45). Written by the site, never the agent.
   */
  notice?: () => string;
  /** The site's clock, for a pending order's `expiresAt`. Default `Date.now`; use the ledger's own. */
  now?: () => number;
  /** How long a pending order can be confirmed. Default `ORDER_TTL_MS` (24 hours). */
  orderTtlMs?: number;
  /** How long a cart change can be undone. Default `CART_UNDO_MS` (7 days). */
  undoForMs?: number;
}

export function groceryTools(bridge: Bridge, store: Store, opts: ToolOptions = {}) {
  const now = opts.now ?? Date.now;
  const orderTtl = opts.orderTtlMs ?? ORDER_TTL_MS;
  const undoForMs = opts.undoForMs ?? CART_UNDO_MS;

  /** An undo puts back `before`; if the line has changed since (the person, or a later change), it would undo that too. */
  const unchanged = (sku: string, qty?: number) => {
    const line = store.line(sku);
    const name = store.product(sku)?.name ?? sku;

    if (!line) return `${name} is no longer in the cart, so there is nothing to undo here.`;

    if (qty !== undefined && line.qty !== qty)
      return `${name} has changed since (it is now ${line.qty}). Undo would overwrite that change, so it was left as it is.`;

    return true;
  };

  const product = (id: unknown) => {
    const p = typeof id === "string" ? store.product(id) : undefined;

    if (!p) throw new Error(`There is no product "${String(id)}".`);

    return p;
  };

  const count = (n: unknown) => {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 20)
      throw new Error("qty must be a whole number from 1 to 20.");

    return n;
  };

  const notInCart = (id: string) => {
    if (store.line(id)) throw new Error(`${product(id).name} is already in the cart. Use set_quantity.`);
  };

  const args = (a: unknown) => (a && typeof a === "object" ? a : {}) as Record<string, unknown>;

  /** Arguments that aren't an object read as empty, so validation says what is missing. */
  const safe =
    <A>(f: (a: A) => Description) =>
    (a: A) =>
      f(args(a) as A);

  /** Site-written text per call. Also validates the arguments: a throw goes back to the agent and records nothing. */
  const describe = {
    get_order_history: (): Description => ({
      target: { id: "history", label: "Past orders" },
      summary: "Read past orders",
    }),
    add_to_cart: (a: AddArgs): Description => {
      const p = product(a.sku);
      const n = count(a.qty);
      notInCart(a.sku);

      // Out of stock goes through substitute_item, so the person is asked to check the replacement.
      if (!store.inStock(a.sku))
        throw new Error(`${p.name} is out of stock. Use substitute_item to pick a replacement.`);

      return {
        target: { id: "line-" + a.sku, label: p.name },
        before: { sku: a.sku, qty: 0 },
        summary: `Added ${p.name}`,
        afterText: `${n} × ${p.unit}`,
      };
    },
    substitute_item: (a: SubstituteArgs): Description => {
      const want = product(a.want);
      const use = product(a.use);
      const n = count(a.qty);

      if (a.want === a.use) throw new Error("want and use must be different products.");

      // The flag states a site fact, so the site checks it: substitutes are only for what is out of stock.
      if (store.inStock(a.want)) throw new Error(`${want.name} is in stock. Use add_to_cart.`);

      if (!store.inStock(a.use)) throw new Error(`${use.name} is out of stock too.`);
      notInCart(a.use);

      return {
        target: { id: "line-" + a.use, label: use.name },
        before: { sku: a.want, qty: n },
        summary: `Swapped ${want.name.toLowerCase()} for ${use.name.toLowerCase()}`,
        beforeText: `${n} × ${want.name}`,
        afterText: `${n} × ${use.name}`,
        // A substitution is always a judgment call, so the site always flags it for a look.
        flag: { reason: `${want.name} is out of stock, so the agent picked ${use.name.toLowerCase()}.` },
      };
    },
    set_quantity: (a: AddArgs): Description => {
      const p = product(a.sku);
      const n = count(a.qty);
      const line = store.line(a.sku);

      if (!line) throw new Error(`${p.name} is not in the cart. Use add_to_cart.`);

      if (line.qty === n) throw new Error(`${p.name} is already at ${n}.`);

      return {
        target: { id: "line-" + a.sku, label: p.name },
        before: { sku: a.sku, qty: line.qty },
        summary: `${p.name}: ${line.qty} to ${n} ${p.unit}`,
        beforeText: `${line.qty} ${p.unit}`,
        afterText: `${n} ${p.unit}`,
      };
    },
    remove_from_cart: (a: RemoveArgs): Description => {
      const p = product(a.sku);
      const line = store.line(a.sku);

      if (!line) throw new Error(`${p.name} is not in the cart.`);

      return {
        target: { id: "line-" + a.sku, label: p.name },
        before: { sku: a.sku, qty: line.qty },
        summary: `Removed ${p.name}`,
        beforeText: `${line.qty} × ${p.unit}`,
      };
    },
    place_order: (a: OrderArgs): Description => {
      if (!DELIVERY.includes(a.delivery)) throw new Error(`delivery must be one of: ${DELIVERY.join(", ")}.`);

      if (!store.lines().length) throw new Error("The cart is empty.");

      // What the order is, so two waiting orders never read the same: count, total, slot.
      const lines = store.lines().map((l) => ({ ...l, ...product(l.sku) }));
      const total = Math.round(lines.reduce((t, l) => t + l.price * l.qty, 0) * 100) / 100;

      return {
        target: { id: "order", label: "Order" },
        summary: "Place the order",
        afterText: `${orderText({ lines, total })} · ${SLOT[a.delivery] ?? a.delivery}`,
        expiresAt: now() + orderTtl,
      };
    },
  };

  const wrapped: WrappedTool[] = [
    bridge.wrapTool(
      {
        name: "get_order_history",
        description: "Read the person's past grocery orders.",
        inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 10 } } },
        execute: (a: { limit?: number }) => store.pastOrders(typeof a?.limit === "number" ? a.limit : 3),
      },
      { risk: "read", action: "history.read", describe: safe(describe.get_order_history) },
    ),
    bridge.wrapTool(
      {
        name: "add_to_cart",
        description: "Add a product to the cart. The person can undo it.",
        inputSchema: { type: "object", properties: { sku, qty }, required: ["sku", "qty"] },
        // Purely additive (MCP): it only adds a new line, and refuses a product already in the cart.
        annotations: { destructiveHint: false },
        execute: (a: AddArgs) => {
          store.add({ sku: a.sku, qty: a.qty });
        },
      },
      {
        risk: "reversible",
        action: "cart.add",
        creates: true,
        undoForMs,
        describe: safe(describe.add_to_cart),
        revert: (r: ChangeRecord) => store.remove((r.after as AddArgs).sku),
      },
    ),
    bridge.wrapTool(
      {
        name: "substitute_item",
        description: "Add a replacement for a product that is out of stock. The person is asked to check it.",
        inputSchema: { type: "object", properties: { want: sku, use: sku, qty }, required: ["want", "use", "qty"] },
        execute: (a: SubstituteArgs) => {
          store.add({ sku: a.use, qty: a.qty });
        },
      },
      {
        // Undoing a substitute removes the substitute; the wanted item was out of stock, so it isn't put back.
        risk: "reversible",
        action: "cart.substitute",
        creates: true,
        undoForMs,
        describe: safe(describe.substitute_item),
        canRevert: (r: ChangeRecord) => unchanged((r.after as SubstituteArgs).use),
        revert: (r: ChangeRecord) => store.remove((r.after as SubstituteArgs).use),
      },
    ),
    bridge.wrapTool(
      {
        name: "set_quantity",
        description: "Change the quantity of a product already in the cart. The person can undo it.",
        inputSchema: { type: "object", properties: { sku, qty }, required: ["sku", "qty"] },
        execute: (a: AddArgs) => {
          store.setQty(a.sku, a.qty);
        },
      },
      {
        risk: "reversible",
        action: "cart.setQty",
        undoForMs,
        describe: safe(describe.set_quantity),
        canRevert: (r: ChangeRecord) => {
          const a = r.after as AddArgs;

          return unchanged(a.sku, a.qty);
        },
        revert: (r: ChangeRecord) => {
          const b = r.before as Line;
          store.setQty(b.sku, b.qty);
        },
      },
    ),
    bridge.wrapTool(
      {
        name: "remove_from_cart",
        description: "Take a product out of the cart. The person can undo it.",
        inputSchema: { type: "object", properties: { sku }, required: ["sku"] },
        execute: (a: RemoveArgs) => {
          store.remove(a.sku);
        },
      },
      {
        risk: "reversible",
        action: "cart.remove",
        undoForMs,
        describe: safe(describe.remove_from_cart),
        // Undo puts the line back as it was, unless the product is back in the cart since.
        canRevert: (r: ChangeRecord) => {
          const b = r.before as Line;

          return store.line(b.sku)
            ? `${store.product(b.sku)?.name ?? b.sku} is back in the cart since, so there is nothing to put back.`
            : true;
        },
        revert: (r: ChangeRecord) => store.add(r.before as Line),
      },
    ),
    bridge.wrapTool(
      {
        name: "place_order",
        description:
          "Prepare the order for checkout. The person must confirm it on the site with their passkey; until then it is not placed. Call review_cart_changes after this, last.",
        inputSchema: {
          type: "object",
          properties: { delivery: { type: "string", enum: DELIVERY } },
          required: ["delivery"],
        },
        // Runs only when the person confirms, never on the agent's call.
        // Awaited by the ledger, so a refused or failed server call leaves the order failed, not confirmed.
        execute: (o: OrderAfter, { record }) => store.placeOrder(o, record),
      },
      {
        risk: "irreversible",
        action: "order.place",
        describe: safe(describe.place_order),
        // The passkey covers exactly these lines and this total. Only `delivery` comes from the agent;
        // later cart edits by the agent don't change the pending order.
        after: (a: OrderArgs): OrderAfter => {
          // Name and price too: a catalog change while the order waits must not change what the person reads or pays.
          const lines = store.lines().map((l) => {
            const p = product(l.sku);

            return { sku: l.sku, qty: l.qty, name: p.name, price: p.price };
          });

          const total = Math.round(lines.reduce((t, l) => t + l.price * l.qty, 0) * 100) / 100;

          return { delivery: (args(a) as OrderArgs).delivery, lines, total };
        },
      },
    ),
    bridge.finishTool({
      name: "review_cart_changes",
      description:
        "Call last, once, after every other change and after place_order. Shows the person what changed and what waits for them, and returns the same.",
    }),
  ];

  const notice = opts.notice;

  const tools: WrappedTool[] = notice
    ? wrapped.map((t) =>
        Object.freeze({
          ...t,
          execute: async (args?: unknown, o?: Parameters<WrappedTool["execute"]>[1]) => {
            const r = await t.execute(args, o);
            const line = notice();

            return line ? { ...r, content: [...r.content, { type: "text" as const, text: line }] } : r;
          },
        }),
      )
    : wrapped;

  /** The target a call would change, for the marks between the simulated agent's steps. */
  const targetOf = (name: string, a: unknown): Target | null => {
    const d = describe[name as keyof typeof describe] as ((a: never) => Description) | undefined;

    try {
      return d ? d(args(a) as never).target : null;
    } catch {
      return null;
    }
  };

  return { tools, byName: (name: string) => tools.find((t) => t.name === name), targetOf };
}
