/**
 * The one place the Shopify example checks values it didn't make: Shopify's tool results and cart
 * actions, the agent's arguments and the stored run. WebMCP passes JSON both ways (tool input in,
 * JSON-serializable results out), so those are typed `Json` where they enter; every other check here
 * is a type guard that looks at the value before the code relies on it.
 */
import type { CartLine } from "./cart.js";

/** A JSON value, as WebMCP passes tool arguments and results. */
export type Json = string | number | boolean | null | Json[] | JsonObject;

/** A JSON object whose fields the site hasn't read yet. */
export interface JsonObject {
  [key: string]: Json | undefined;
}

/** `Object(v)` returns `v` itself only for an object (an array too, so those are left out). */
export function isObject(v: Json | undefined): v is JsonObject {
  return Object(v) === v && !Array.isArray(v);
}

/** Only a string is its own `String(v)`. */
export function isText(v: Json | undefined): v is string {
  return String(v) === v;
}

/** A whole number of zero or more (a quantity). */
export function isCount(v: Json | undefined): v is number {
  return Number.isInteger(v);
}

/** JSON numbers are always finite. */
export function isNumber(v: Json | undefined): v is number {
  return Number.isFinite(v);
}

/** The value at `path` (e.g. `catalog.navigate`), or `undefined` when a step isn't an object. */
export function field(v: Json | undefined, path: string): Json | undefined {
  let at = v;

  for (const k of path.split(".")) at = isObject(at) ? at[k] : undefined;

  return at;
}

/** A record's `before` or a stored cart: the site wrote it, but it came back through the ledger or storage. */
export function isCartLines(v: unknown): v is CartLine[] {
  return (
    Array.isArray(v) &&
    v.every((l) => isObject(l) && isText(l.id) && isText(l.merchandiseId) && isCount(l.quantity) && isText(l.title))
  );
}
