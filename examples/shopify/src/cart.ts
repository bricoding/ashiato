/**
 * Pure cart helpers for the Shopify test. No DOM, no Shopify globals, so the shapes can be checked
 * without a store.
 *
 * Shopify documents `Shopify.actions.updateCart`'s input but not `getCart`'s result or the WebMCP
 * cart tools' arguments. The readers below accept the likely shapes and return `null` for anything
 * else. The spike on the maintainer's store replaces the guesses with the real shapes.
 */
import { isCount, isNumber, isObject, isText } from "./parse.js";
import type { Json } from "./parse.js";

/** One cart line, as the site reads it. `merchandiseId` is the variant's id. */
export interface CartLine {
  id: string;
  merchandiseId: string;
  quantity: number;
  title: string;
}

/** What an agent asks the cart to hold: a variant and a quantity. */
export interface WantedLine {
  merchandiseId: string;
  quantity: number;
}

/** A line for `Shopify.actions.updateCart`: `merchandiseId` adds, `id` updates, quantity 0 removes. */
export type UpdateLine = { merchandiseId: string; quantity: number } | { id: string; quantity: number };

const str = (v: Json | undefined): string | undefined => (isText(v) && v ? v : isNumber(v) ? String(v) : undefined);

const qty = (v: Json | undefined): number | undefined => (isCount(v) && v >= 0 ? v : undefined);

/** A list from an array or a GraphQL-style `{ nodes }` / `{ edges: [{ node }] }`. */
function list(v: Json | undefined): (Json | undefined)[] | undefined {
  if (Array.isArray(v)) return v;

  if (!isObject(v)) return undefined;

  if (Array.isArray(v.nodes)) return v.nodes;

  if (Array.isArray(v.edges)) return v.edges.map((e) => (isObject(e) ? e.node : undefined));

  return undefined;
}

/** The cart from `getCart()` or an `updateCart` result (`{ cart }`). `null` when the shape is unknown. */
export function readCart(raw: Json | undefined): CartLine[] | null {
  const cart = isObject(raw) && isObject(raw.cart) ? raw.cart : raw;

  if (!isObject(cart)) return null;

  const lines = list(cart.lines) ?? list(cart.line_items) ?? list(cart.items);

  if (!lines) return null;

  const out: CartLine[] = [];

  for (const l of lines) {
    if (!isObject(l)) return null;

    const m = isObject(l.merchandise) ? l.merchandise : isObject(l.item) ? l.item : {};
    const product = isObject(m.product) ? m.product : {};
    const id = str(l.id) ?? str(l.key);
    const merchandiseId = str(m.id) ?? str(l.merchandiseId) ?? str(l.variant_id);
    const quantity = qty(l.quantity);

    if (!id || !merchandiseId || quantity === undefined) return null;

    const title = str(product.title) ?? str(m.title) ?? str(l.title) ?? str(l.product_title) ?? "an item";
    out.push({ id, merchandiseId, quantity, title });
  }

  return out;
}

/** The lines an agent's cart call asks for. `null` when the arguments have no line list it knows. */
export function readWanted(args: Json | undefined): WantedLine[] | null {
  if (!isObject(args)) return null;

  const cart = isObject(args.cart) ? args.cart : args;
  const lines = list(cart.line_items) ?? list(cart.lines);

  if (!lines) return null;

  const out: WantedLine[] = [];

  for (const l of lines) {
    if (!isObject(l)) return null;

    const item = isObject(l.item) ? l.item : isObject(l.merchandise) ? l.merchandise : {};
    const merchandiseId = str(item.id) ?? str(l.merchandiseId) ?? str(l.variant_id) ?? str(l.id);
    const quantity = qty(l.quantity) ?? 1;

    if (!merchandiseId) return null;

    out.push({ merchandiseId, quantity });
  }

  return out;
}

/** Quantity per variant, lines of the same variant added together. */
function counts(lines: readonly { merchandiseId: string; quantity: number }[]): Map<string, number> {
  const m = new Map<string, number>();

  for (const l of lines) if (l.quantity > 0) m.set(l.merchandiseId, (m.get(l.merchandiseId) ?? 0) + l.quantity);

  return m;
}

/** True when both carts hold the same variants in the same quantities. */
export function sameCart(a: readonly CartLine[], b: readonly CartLine[]): boolean {
  const x = counts(a);
  const y = counts(b);

  if (x.size !== y.size) return false;

  for (const [k, n] of x) if (y.get(k) !== n) return false;

  return true;
}

/** A variant's name: from the cart, else from what the site learned (catalog results), else its id. */
export function itemName(
  merchandiseId: string,
  lines: readonly CartLine[],
  nameOf: (merchandiseId: string) => string | undefined = () => undefined,
): string {
  return (
    lines.find((l) => l.merchandiseId === merchandiseId)?.title ??
    nameOf(merchandiseId) ??
    `item ${merchandiseId.split("/").pop()}`
  );
}

/**
 * The variants a cart call asked for that the cart doesn't hold afterwards, or holds fewer of
 * (Shopify adds an out-of-stock item at quantity 0 and still says "Created the cart", run 7 R1).
 */
export function shortfall(after: readonly CartLine[], wanted: readonly WantedLine[]): string[] {
  const got = counts(after);

  return [...counts(wanted)].flatMap(([id, n]) => ((got.get(id) ?? 0) < n ? [id] : []));
}

/**
 * Variants a cart call adds that the cart didn't hold and that the agent's refused call didn't ask
 * for either: after the store refused an item, these are the agent's stand-ins for it. Re-adding what
 * the refused call already asked for (the rest of the same order) is not a substitute.
 */
export function standIns(
  before: readonly CartLine[],
  wanted: readonly WantedLine[],
  asked: ReadonlySet<string>,
): string[] {
  const was = counts(before);

  return [...counts(wanted).keys()].filter((id) => !was.has(id) && !asked.has(id));
}

/**
 * Names from a catalog tool's text: search_catalog's `- Name (id: …, handle: …, variant_id: V)` and
 * get_product's `Name has N variants.` then `- Variant (id: V)`. A variant called "Default Title" is
 * the product itself.
 */
export function namesFromText(text: string): [string, string][] {
  const out: [string, string][] = [];

  const search =
    /- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+, variant_id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g;

  for (const m of text.matchAll(search)) out.push([m[2]!, m[1]!]);

  const product = /^(.+?) has \d+ variants?\./m.exec(text)?.[1];

  if (product) {
    for (const m of text.matchAll(/- (.+?) \(id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g)) {
      out.push([m[2]!, m[1] === "Default Title" ? product : `${product} – ${m[1]}`]);
    }
  }

  return out;
}

/** "a", "a and b", "a, b and c". */
function and(items: readonly string[]): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** An item with its quantity first when there is more than one: "Pumpkin Biscuits", "2 Chicken Training Treats". */
const counted = (name: string, n: number) => (n > 1 ? `${n} ${name}` : name);

interface Diff {
  added: [string, number][];
  removed: string[];
  changed: [string, number, number][];
}

/** What a call changes: variants it adds (with the quantity), removes, or holds in a different quantity. */
function diff(before: readonly CartLine[], wanted: readonly WantedLine[], name: (id: string) => string): Diff {
  const was = counts(before);
  const now = counts(wanted);
  const out: Diff = { added: [], removed: [], changed: [] };

  for (const [id, n] of now) {
    const old = was.get(id);

    if (old === undefined) out.added.push([name(id), n]);
    else if (old !== n) out.changed.push([name(id), old, n]);
  }

  for (const [id] of was) if (!now.has(id)) out.removed.push(name(id));

  return out;
}

/**
 * Site-written words for a call that sets the cart to `wanted`, from the cart `before` it: short, with
 * the quantity first and no "×", so the row, the Undo button's name and the announcement all stay short.
 * Names come from the site's own cart; a variant the cart hasn't held yet is named by its id until the
 * spike adds a catalog lookup.
 */
export function describeChange(
  before: readonly CartLine[],
  wanted: readonly WantedLine[],
  nameOf: (merchandiseId: string) => string | undefined = () => undefined,
): string {
  const d = diff(before, wanted, (id) => itemName(id, before, nameOf));
  const kinds = [d.added.length, d.removed.length, d.changed.length].filter(Boolean).length;
  const total = d.added.length + d.removed.length + d.changed.length;

  if (!total) return "No change to your cart";

  if (kinds > 1) return `Changed ${total} items in your cart`;

  if (d.changed.length) {
    const [name, from, to] = d.changed[0]!;

    return total === 1 ? `Changed ${name} from ${from} to ${to}` : `Changed ${total} items in your cart`;
  }

  if (d.removed.length) {
    if (total === 1) return `Removed ${d.removed[0]}`;

    return total === 2 ? `Removed ${and(d.removed)}` : `Removed ${d.removed[0]} and ${total - 1} more`;
  }

  if (total === 1) return `Added ${counted(...d.added[0]!)}`;

  if (total === 2) return `Added ${and(d.added.map((a) => counted(...a)))}`;

  return `Added ${d.added[0]![0]} and ${total - 1} more`;
}

/** The cart as one line of text, for the review panel's before text when a call changes nothing. */
export function cartText(lines: readonly CartLine[]): string {
  // A line at quantity 0 (Shopify's out-of-stock add) isn't in the cart for the person.
  const held = lines.filter((l) => l.quantity > 0);

  if (!held.length) return "Your cart was empty";

  return held.map((l) => counted(l.title, l.quantity)).join(", ");
}

/**
 * Extra review text only for a call that changes several items, because the summary can't hold the
 * quantities: the signed change per item, after side only ("+2 Peanut Butter Pup Bites, −1 Pumpkin
 * Biscuits"). A call that changes one item says it all in its summary, so it adds none (`{}`).
 * `null` when nothing changes.
 */
export function changedText(
  before: readonly CartLine[],
  wanted: readonly WantedLine[],
  nameOf: (merchandiseId: string) => string | undefined = () => undefined,
): { afterText?: string } | null {
  const was = counts(before);
  const now = counts(wanted);
  const ids = [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id));

  if (!ids.length) return null;

  if (ids.length === 1) return {};

  // Two new items, or two items gone: the summary already names both ("Added 2 Chicken Training
  // Treats and Bully Sticks (6-pack)"), so a "+2 …, +1 …" line would only repeat it.
  const allNew = ids.every((id) => !was.get(id));
  const allGone = ids.every((id) => !now.get(id));

  if (ids.length === 2 && (allNew || allGone)) return {};

  const signed = ids.map((id) => {
    const by = (now.get(id) ?? 0) - (was.get(id) ?? 0);

    return `${by > 0 ? "+" : "−"}${Math.abs(by)} ${itemName(id, before, nameOf)}`;
  });

  return { afterText: signed.join(", ") };
}

/**
 * What the person hears when they undo a change, said by what happened to the cart. `after` is the
 * cart right after the change. Falls back to the summary when the cart can't tell.
 */
export function undoneText(
  record: { summary: string; before?: readonly CartLine[] },
  after: readonly CartLine[] | undefined,
): string {
  const { before } = record;

  if (!before || !after) return `Undid: ${record.summary}.`;
  const d = diff(before, after, (id) => itemName(id, [...after, ...before]));
  const total = d.added.length + d.removed.length + d.changed.length;

  if (total === 1 && d.added.length) return `Took ${d.added[0]![0]} out of your cart.`;

  if (total === 1 && d.removed.length) return `${d.removed[0]} is back in your cart.`;

  return `Undid: ${record.summary[0]!.toLowerCase()}${record.summary.slice(1)}.`;
}

/** What the person hears when they keep a change: the item it touched, else the summary. */
export function keptText(
  record: { summary: string; before?: readonly CartLine[] },
  after: readonly CartLine[] | undefined,
): string {
  const { before } = record;

  if (!before || !after) return `Kept: ${record.summary}.`;
  const d = diff(before, after, (id) => itemName(id, [...after, ...before]));
  const names = [...d.added.map(([n]) => n), ...d.removed, ...d.changed.map(([n]) => n)];

  return names.length === 1 ? `Kept ${names[0]}.` : `Kept: ${record.summary}.`;
}

/** `updateCart` lines that turn `current` back into `before`. Empty when they already match. */
export function restoreLines(current: readonly CartLine[], before: readonly CartLine[]): UpdateLine[] {
  const want = counts(before);
  const seen = new Set<string>();
  const out: UpdateLine[] = [];

  for (const l of current) {
    const n = seen.has(l.merchandiseId) ? 0 : (want.get(l.merchandiseId) ?? 0);
    seen.add(l.merchandiseId);

    if (n !== l.quantity) out.push({ id: l.id, quantity: n });
  }

  for (const [merchandiseId, quantity] of want) if (!seen.has(merchandiseId)) out.push({ merchandiseId, quantity });

  return out;
}

/**
 * Products a catalog result shows as out of stock: a search_catalog line with no `variant_id` (nothing
 * can be bought), or a get_product whose every variant says "unavailable". `looked` is true for
 * get_product: the agent asked for that product itself, not for a list (run 7 R10).
 */
export function unavailableFromText(text: string): { title: string; looked: boolean }[] {
  const out: { title: string; looked: boolean }[] = [];

  for (const m of text.matchAll(/^- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+\)/gm)) {
    out.push({ title: m[1]!, looked: false });
  }

  const product = /^(.+?) has \d+ variants?\./m.exec(text)?.[1];
  const variants = [...text.matchAll(/^- .+\(id: gid:\/\/shopify\/ProductVariant\/\d+\).*$/gm)].map((m) => m[0]);

  if (product && variants.length && variants.every((v) => v.endsWith(" - unavailable"))) {
    out.push({ title: product, looked: true });
  }

  return out;
}

/** A title's words, lower case, without a trailing plural "s" or a part in brackets ("(6-pack)"). */
function words(s: string): string[] {
  return s
    .replace(/\([^)]*\)/g, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .flatMap((w) => (w ? [w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w] : []));
}

/**
 * True when a search for `query` names the product `title`: every word of the title is in the query
 * ("salmon training treats" names Salmon Training Treats; "treats" alone names nothing).
 */
export function asksFor(query: string, title: string): boolean {
  const q = new Set(words(query));
  const t = words(title);

  return t.length > 0 && t.every((w) => q.has(w));
}

/**
 * After an item the agent looked for came back out of stock: the variants a cart call adds that the
 * cart didn't hold and that none of the run's searches named. Those are the agent's own picks, so the
 * site flags them; an add the agent searched for by name is what the shopper asked for (run 7 R10).
 */
export function picksFor(
  before: readonly CartLine[],
  wanted: readonly WantedLine[],
  queries: readonly string[],
  nameOf: (merchandiseId: string) => string | undefined = () => undefined,
): string[] {
  const was = counts(before);

  return [...counts(wanted).keys()].filter(
    (id) => !was.has(id) && !queries.some((q) => asksFor(q, itemName(id, before, nameOf))),
  );
}
