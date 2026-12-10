import { expectTypeOf, it } from "vitest";
import { Ledger } from "../src/index.js";
import type { ReviewSource, ReviewSourceEvent } from "../src/index.js";

// Type-level: `pnpm typecheck` fails if Ledger stops satisfying ReviewSource (decision D3).
it("Ledger satisfies ReviewSource, the only surface ashi-review uses", () => {
  expectTypeOf<Ledger>().toExtend<ReviewSource>();
  const source: ReviewSource = new Ledger();
  expectTypeOf(source.revertAll).returns.resolves.toHaveProperty("reverted");
  expectTypeOf<ReviewSourceEvent>().toEqualTypeOf<"change" | "batchstart" | "batchend">();
});

it("ReviewSource has no way to confirm, decline, record or challenge", () => {
  type Keys = keyof ReviewSource;

  expectTypeOf<
    Extract<Keys, "confirm" | "decline" | "record" | "challenge" | "register" | "export">
  >().toEqualTypeOf<never>();
});
