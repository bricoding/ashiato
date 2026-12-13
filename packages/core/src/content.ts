/** Stable JSON: object keys sorted, `undefined` members dropped. Two equal values always give the same string. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- exported API (frozen): hashes any JSON-like value
export function canonical(value: unknown): string {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- telling objects from primitives is the point
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";

  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;

  const members = Object.entries(value)
    .filter(([, member]) => member !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return `{${members.map(([k, member]) => `${JSON.stringify(k)}:${canonical(member)}`).join(",")}}`;
}
