/**
 * Wraps a load so only the newest call's answer is applied: each call takes a number, and an answer
 * that arrives after a newer call started is dropped. The site page re-reads its cart on every
 * ledger event, and two reads can come back out of order.
 */
export function latestOnly<T>(load: () => Promise<T>, apply: (value: T) => void): () => Promise<void> {
  let seq = 0;

  return async () => {
    const mine = ++seq;
    const value = await load();

    if (mine === seq) apply(value);
  };
}
