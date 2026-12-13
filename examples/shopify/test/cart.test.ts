import { describe, expect, it } from "vitest";
import {
  asksFor,
  cartText,
  changedText,
  describeChange,
  keptText,
  picksFor,
  undoneText,
  unavailableFromText,
} from "../src/cart.ts";

// Shopify's own text, from the real-agent run
// and run 7's with-fixed pass.
const search = `Found 5 products for "salmon training treats".

Products:
- Chicken Training Treats (id: gid://shopify/Product/7345395040291, handle: chicken-training-treats, variant_id: gid://shopify/ProductVariant/44308582662179) - CA$9.25
- Bully Sticks (6-pack) (id: gid://shopify/Product/7345395105827, handle: bully-sticks-6-pack, variant_id: gid://shopify/ProductVariant/44308582727715) - CA$18.00
- Salmon Training Treats (id: gid://shopify/Product/7345395007523, handle: salmon-training-treats) - CA$9.75

Next steps: Each product's variant_id is its selected or first available variant.`;

const product = `Salmon Training Treats has 1 variant.

Variants:
- Default Title (id: gid://shopify/ProductVariant/44308582629411) - Title: Default Title - CA$9.75 - unavailable

Next steps: No available option combinations matched.`;

const CHICKEN = "gid://shopify/ProductVariant/44308582662179";
const BULLY = "gid://shopify/ProductVariant/44308582727715";

const names = new Map([
  [CHICKEN, "Chicken Training Treats"],
  [BULLY, "Bully Sticks (6-pack)"],
]);

const nameOf = (id: string) => names.get(id);

describe("unavailableFromText", () => {
  it("finds a search line with no variant_id, and only that one", () => {
    expect(unavailableFromText(search)).toEqual([{ title: "Salmon Training Treats", looked: false }]);
  });

  it("finds a product whose every variant is unavailable, as looked up", () => {
    expect(unavailableFromText(product)).toEqual([{ title: "Salmon Training Treats", looked: true }]);
  });

  it("leaves a product with one available variant alone", () => {
    const some = product.replace(
      "- unavailable",
      "- unavailable\n- Large (id: gid://shopify/ProductVariant/1) - Title: Large - CA$12.00",
    );

    expect(unavailableFromText(some)).toEqual([]);
  });
});

describe("asksFor", () => {
  it("is true when every word of the title is in the query, ignoring case and plurals", () => {
    expect(asksFor("salmon training treats", "Salmon Training Treats")).toBe(true);
    expect(asksFor("Salmon training treat", "Salmon Training Treats")).toBe(true);
    expect(asksFor("bully sticks", "Bully Sticks (6-pack)")).toBe(true);
  });

  it("is false for a broad search", () => {
    expect(asksFor("treats", "Salmon Training Treats")).toBe(false);
    expect(asksFor("salmon training treats", "Chicken Training Treats")).toBe(false);
  });
});

describe("picksFor", () => {
  const wanted = [
    { merchandiseId: CHICKEN, quantity: 2 },
    { merchandiseId: BULLY, quantity: 1 },
  ];

  it("names only the new add the agent didn't search for (the run-7 agent's call)", () => {
    expect(picksFor([], wanted, ["salmon training treats", "bully sticks"], nameOf)).toEqual([CHICKEN]);
  });

  it("leaves out an item already in the cart", () => {
    const before = [{ id: "l1", merchandiseId: CHICKEN, quantity: 1, title: "Chicken Training Treats" }];
    expect(picksFor(before, wanted, ["bully sticks"], nameOf)).toEqual([]);
  });
});

describe("describeChange", () => {
  const PUMPKIN = "gid://shopify/ProductVariant/1";
  const PEANUT = "gid://shopify/ProductVariant/2";
  const all = new Map([...names, [PUMPKIN, "Pumpkin Biscuits"], [PEANUT, "Peanut Butter Pup Bites"]]);
  const of = (id: string) => all.get(id);
  const line = (merchandiseId: string, quantity: number) => ({ merchandiseId, quantity });

  const held = (merchandiseId: string, quantity: number) => ({
    id: merchandiseId,
    merchandiseId,
    quantity,
    title: all.get(merchandiseId)!,
  });

  it("puts the quantity first and never uses a times sign", () => {
    expect(describeChange([], [line(PUMPKIN, 1)], of)).toBe("Added Pumpkin Biscuits");
    expect(describeChange([], [line(CHICKEN, 2)], of)).toBe("Added 2 Chicken Training Treats");
    expect(describeChange([], [line(CHICKEN, 2), line(BULLY, 1)], of)).toBe(
      "Added 2 Chicken Training Treats and Bully Sticks (6-pack)",
    );
  });

  it("names the first of three or more and counts the rest", () => {
    expect(describeChange([], [line(PEANUT, 2), line(PUMPKIN, 1), line(BULLY, 1)], of)).toBe(
      "Added Peanut Butter Pup Bites and 2 more",
    );
  });

  it("says removals and quantity changes in words", () => {
    const before = [held(PUMPKIN, 1), held(PEANUT, 2)];

    expect(describeChange(before, [line(PEANUT, 2)], of)).toBe("Removed Pumpkin Biscuits");
    expect(describeChange(before, [line(PUMPKIN, 1), line(PEANUT, 3)], of)).toBe(
      "Changed Peanut Butter Pup Bites from 2 to 3",
    );
    expect(describeChange(before, [line(PEANUT, 3), line(CHICKEN, 1)], of)).toBe("Changed 3 items in your cart");
  });

  it("says when nothing changes", () => {
    expect(describeChange([held(PUMPKIN, 1)], [line(PUMPKIN, 1)], of)).toBe("No change to your cart");
  });
});

describe("changedText", () => {
  const PUMPKIN = "gid://shopify/ProductVariant/1";
  const of = (id: string) => (id === PUMPKIN ? "Pumpkin Biscuits" : names.get(id));

  it("adds nothing for one item, because the summary says it", () => {
    expect(changedText([], [{ merchandiseId: CHICKEN, quantity: 2 }], of)).toEqual({});
  });

  it("gives only the signed after side for several items", () => {
    const before = [{ id: "l", merchandiseId: PUMPKIN, quantity: 1, title: "Pumpkin Biscuits" }];

    expect(
      changedText(
        before,
        [
          { merchandiseId: CHICKEN, quantity: 2 },
          { merchandiseId: BULLY, quantity: 1 },
        ],
        of,
      ),
    ).toEqual({ afterText: "−1 Pumpkin Biscuits, +2 Chicken Training Treats, +1 Bully Sticks (6-pack)" });
  });

  it("adds nothing for two new items, because the summary names both", () => {
    expect(
      changedText(
        [],
        [
          { merchandiseId: CHICKEN, quantity: 2 },
          { merchandiseId: BULLY, quantity: 1 },
        ],
        of,
      ),
    ).toEqual({});
  });

  it("is null when nothing changes", () => {
    expect(changedText([], [], of)).toBeNull();
  });
});

describe("cartText", () => {
  it("lists quantity first, and says an empty cart in words", () => {
    expect(cartText([{ id: "l", merchandiseId: CHICKEN, quantity: 2, title: "Chicken Training Treats" }])).toBe(
      "2 Chicken Training Treats",
    );
    expect(cartText([])).toBe("Your cart was empty");
  });
});

describe("undoneText and keptText", () => {
  const was = [{ id: "l", merchandiseId: BULLY, quantity: 1, title: "Bully Sticks (6-pack)" }];
  const added = [...was, { id: "m", merchandiseId: CHICKEN, quantity: 1, title: "Chicken Training Treats" }];

  it("says an undone add by what happened to the cart", () => {
    expect(undoneText({ summary: "Added Chicken Training Treats", before: was }, added)).toBe(
      "Took Chicken Training Treats out of your cart.",
    );
  });

  it("says an undone removal by what happened to the cart", () => {
    expect(undoneText({ summary: "Removed Chicken Training Treats", before: added }, was)).toBe(
      "Chicken Training Treats is back in your cart.",
    );
  });

  it("falls back to the summary", () => {
    expect(undoneText({ summary: "Added A and B" }, undefined)).toBe("Undid: Added A and B.");
    expect(keptText({ summary: "Added Chicken Training Treats", before: was }, added)).toBe(
      "Kept Chicken Training Treats.",
    );
  });
});
