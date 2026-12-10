import type { Store } from "./tools.js";

/**
 * The same grocery tools without Ashiato: plain WebMCP tool definitions over the same `Store`, no
 * ledger and no bridge. Only for the token report (`test/tokens.spec.ts`): `?plain` on the dev server
 * registers these instead of the bridge tools, so the report can compare what an agent reads with and
 * without Ashiato. Same names, same arguments, same cart.
 *
 * - `terse`: results say little ("Done."), so an agent checks its work by reading the page.
 * - `informative`: results describe the change and the cart, so the agent needn't read the page.
 *   The fair baseline.
 *
 * `place_order` never places an order here: it stops at "waiting for the person", as with Ashiato.
 */
export type PlainMode = "terse" | "informative";

export interface PlainTool {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean };
  execute(args: unknown): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>;
}

const DELIVERY = ["sat-9-11"];
const sku = { type: "string", description: 'Product id, for example "sourdough" or "oat-milk".' };
const qty = { type: "integer", minimum: 1, maximum: 20 };
const money = (n: number) => "$" + n.toFixed(2);

/** `changed` runs after every cart change, so the page re-renders (there is no ledger to tell it). */
export function plainTools(store: Store, mode: PlainMode, changed: () => void): PlainTool[] {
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

  const cart = () => {
    const lines = store.lines();
    const items = lines.reduce((n, l) => n + l.qty, 0);
    const total = lines.reduce((t, l) => t + product(l.sku).price * l.qty, 0);

    return `cart has ${items} item${items === 1 ? "" : "s"}, ${money(total)}`;
  };

  /** Terse: "Done."; informative: what changed, then the cart. */
  const said = (change: string) => (mode === "informative" ? `${change}; ${cart()}.` : "Done.");

  const tool = (def: Omit<PlainTool, "execute">, run: (a: Record<string, unknown>) => string): PlainTool => ({
    ...def,
    async execute(args) {
      try {
        const text = run((args && typeof args === "object" ? args : {}) as Record<string, unknown>);

        return { content: [{ type: "text", text }] };
      } catch (e) {
        return { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
      }
    },
  });

  return [
    tool(
      {
        name: "get_order_history",
        description: "Read the person's past grocery orders.",
        inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 10 } } },
        annotations: { readOnlyHint: true },
      },
      (a) => store.pastOrders(typeof a.limit === "number" ? a.limit : 3),
    ),
    tool(
      {
        name: "add_to_cart",
        description: "Add a product to the cart.",
        inputSchema: { type: "object", properties: { sku, qty }, required: ["sku", "qty"] },
      },
      (a) => {
        const p = product(a.sku);
        const n = count(a.qty);
        notInCart(a.sku as string);

        if (!store.inStock(a.sku as string))
          throw new Error(`${p.name} is out of stock. Use substitute_item to pick a replacement.`);
        store.add({ sku: a.sku as string, qty: n });
        changed();

        return said(`Added ${n} × ${p.name}`);
      },
    ),
    tool(
      {
        name: "substitute_item",
        description: "Add a replacement for a product that is out of stock.",
        inputSchema: { type: "object", properties: { want: sku, use: sku, qty }, required: ["want", "use", "qty"] },
      },
      (a) => {
        const want = product(a.want);
        const use = product(a.use);
        const n = count(a.qty);

        if (a.want === a.use) throw new Error("want and use must be different products.");

        if (store.inStock(a.want as string)) throw new Error(`${want.name} is in stock. Use add_to_cart.`);

        if (!store.inStock(a.use as string)) throw new Error(`${use.name} is out of stock too.`);
        notInCart(a.use as string);
        store.add({ sku: a.use as string, qty: n });
        changed();

        // The same fact Ashiato's flag carries: a swap is a judgment call the person may want to check.
        return said(
          `${want.name} is out of stock; added ${n} × ${use.name} instead, and the person may want to check the swap`,
        );
      },
    ),
    tool(
      {
        name: "set_quantity",
        description: "Change the quantity of a product already in the cart.",
        inputSchema: { type: "object", properties: { sku, qty }, required: ["sku", "qty"] },
      },
      (a) => {
        const p = product(a.sku);
        const n = count(a.qty);
        const line = store.line(a.sku as string);

        if (!line) throw new Error(`${p.name} is not in the cart. Use add_to_cart.`);

        if (line.qty === n) throw new Error(`${p.name} is already at ${n}.`);
        const was = line.qty;
        store.setQty(a.sku as string, n);
        changed();

        return said(`${p.name}: ${was} to ${n} ${p.unit}`);
      },
    ),
    tool(
      {
        name: "remove_from_cart",
        description: "Take a product out of the cart.",
        inputSchema: { type: "object", properties: { sku }, required: ["sku"] },
      },
      (a) => {
        const p = product(a.sku);

        if (!store.line(a.sku as string)) throw new Error(`${p.name} is not in the cart.`);
        store.remove(a.sku as string);
        changed();

        return said(`Removed ${p.name}`);
      },
    ),
    tool(
      {
        name: "place_order",
        description:
          "Prepare the order for checkout. The person must confirm it on the site; until then it is not placed.",
        inputSchema: {
          type: "object",
          properties: { delivery: { type: "string", enum: DELIVERY } },
          required: ["delivery"],
        },
        annotations: { consequentialHint: true },
      },
      (a) => {
        if (!DELIVERY.includes(a.delivery as string))
          throw new Error(`delivery must be one of: ${DELIVERY.join(", ")}.`);

        if (!store.lines().length) throw new Error("The cart is empty.");

        // Never calls the store's order endpoint: like Ashiato's place_order, it waits for the person.
        return mode === "informative"
          ? `Waiting for the person to confirm the order on the site (${cart()}). It is not placed yet.`
          : "Waiting for the person to confirm the order on the site.";
      },
    ),
  ];
}

/** Registers the tools on `document.modelContext` (else `navigator.modelContext`); no-op without either. */
export function registerPlainTools(tools: PlainTool[], signal: AbortSignal): void {
  type MC = { registerTool(t: PlainTool, o: { signal: AbortSignal }): unknown };

  const g = globalThis as { document?: { modelContext?: MC }; navigator?: { modelContext?: MC } };
  const mc = g.document?.modelContext ?? g.navigator?.modelContext;

  if (typeof mc?.registerTool !== "function") return;

  for (const t of tools) {
    Promise.resolve()
      .then(() => mc.registerTool(t, { signal }))
      .catch((e) => {
        if ((e as { name?: string })?.name !== "AbortError") console.warn(`Couldn't register ${t.name}:`, e);
      });
  }
}
