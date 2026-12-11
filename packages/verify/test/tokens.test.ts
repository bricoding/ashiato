import { expect, test } from "@playwright/test";
import type { TokenRun } from "../src/index.js";
import {
  IMAGE_TIERS,
  estimateImageTokens,
  estimateTokens,
  resizedImageSize,
  tokenReport,
  tokenReportMarkdown,
} from "../src/index.js";

// Node only: no page. Image values are pinned to the reference implementation in Claude's vision docs
// ("How Claude resizes and pads images", checked 2026-11-22).

test("text: one token per four code points, rounded up", () => {
  expect(estimateTokens("")).toBe(0);
  expect(estimateTokens("abcd")).toBe(1);
  expect(estimateTokens("hello")).toBe(2);
  expect(estimateTokens("Added 1 × Sourdough loaf")).toBe(6);
});

test("text counts code points, not UTF-16 units: an emoji is one code point, a skin-tone one is two", () => {
  // Five emoji: 5 code points (10 UTF-16 units), so 2 tokens, not 3.
  expect("😀😀😀😀😀".length).toBe(10);
  expect(estimateTokens("😀😀😀😀😀")).toBe(2);
  // 👋🏽 is U+1F44B U+1F3FD: two code points.
  expect(estimateTokens("👋🏽👋🏽")).toBe(1);
  expect(estimateTokens("👋🏽👋🏽a")).toBe(2);
});

test("images: 28-px patches, after downscaling to the tier's edge and token limits", () => {
  expect(IMAGE_TIERS["high-resolution"]).toEqual({ maxEdge: 2576, maxTokens: 4784 });
  expect(IMAGE_TIERS.standard).toEqual({ maxEdge: 1568, maxTokens: 1568 });
  // The docs' table.
  expect(estimateImageTokens(200, 200)).toBe(64);
  expect(estimateImageTokens(1000, 1000)).toBe(1296);
  expect(estimateImageTokens(1920, 1080)).toBe(2691);
  expect(estimateImageTokens(1920, 1080, "standard")).toBe(1560);
  expect(resizedImageSize(1920, 1080, "standard")).toEqual([1456, 819]);
  expect(resizedImageSize(3840, 2160)).toEqual([2576, 1449]);
  expect(estimateImageTokens(3840, 2160)).toBe(4784);
  // The A4 scan: under the edge limit, over the standard token budget.
  expect(resizedImageSize(1075, 1520, "standard")).toEqual([924, 1307]);
  expect(estimateImageTokens(1075, 1520)).toBe(2145);
});

test("a tall full-page screenshot is capped by the long edge, so its cost stays bounded", () => {
  expect(resizedImageSize(1280, 6000)).toEqual([550, 2576]);
  expect(estimateImageTokens(1280, 6000)).toBe(1840);
  expect(resizedImageSize(1280, 6000, "standard")).toEqual([335, 1568]);
  expect(estimateImageTokens(1280, 6000, "standard")).toBe(672);
  // Never more than the tier's budget, however tall.
  expect(estimateImageTokens(1280, 60_000)).toBeLessThanOrEqual(4784);
});

test("an empty run costs nothing, and a report with nothing to compare has no savings", () => {
  const r = tokenReport([{ name: "Empty", model: "Reads nothing", steps: [] }]);
  expect(r.runs).toEqual([{ name: "Empty", model: "Reads nothing", steps: [], total: 0 }]);
  expect(r.savings).toEqual([]);
  expect(r.label).toBe("estimate");
});

const RUNS: TokenRun[] = [
  {
    name: "With Ashiato",
    model: "Reads each tool result, then one finish-tool result.",
    steps: [
      {
        name: "add_to_cart",
        reads: [{ kind: "text", label: "result", text: "Added Sourdough loaf. Applied, can be undone." }],
      },
      { name: "review_cart_changes", reads: [{ kind: "text", label: "result", text: "1 change." }] },
    ],
  },
  {
    name: "Plain, reading the page",
    model: "Reads each result and the page's accessibility snapshot after it, then one screenshot.",
    steps: [
      {
        name: "add_to_cart",
        reads: [
          { kind: "text", label: "result", text: "OK" },
          { kind: "text", label: "main ariaSnapshot()", text: "x".repeat(400) },
        ],
      },
      { name: "screenshot", reads: [{ kind: "image", label: "full page", width: 1280, height: 6000 }] },
    ],
  },
];

test("a report has per-step and total estimates, and the first run's saving against each other run", () => {
  const r = tokenReport(RUNS);
  const [ashi, plain] = r.runs;
  expect(ashi!.steps).toEqual([
    { name: "add_to_cart", text: 12, image: 0, tokens: 12 },
    { name: "review_cart_changes", text: 3, image: 0, tokens: 3 },
  ]);
  expect(ashi!.total).toBe(15);
  expect(plain!.steps).toEqual([
    { name: "add_to_cart", text: 101, image: 0, tokens: 101 },
    { name: "screenshot", text: 0, image: 1840, tokens: 1840 },
  ]);
  expect(plain!.total).toBe(1941);
  expect(r.savings).toEqual([{ run: "With Ashiato", against: "Plain, reading the page", tokens: 1926, percent: 99.2 }]);
  // The standard tier caps the screenshot lower.
  expect(tokenReport(RUNS, { tier: "standard" }).runs[1]!.total).toBe(101 + 672);
});

test("a run that reads more than the baseline has a negative saving, not a hidden one", () => {
  const r = tokenReport([RUNS[1]!, RUNS[0]!]);
  expect(r.savings).toEqual([
    { run: "Plain, reading the page", against: "With Ashiato", tokens: -1926, percent: -12840 },
  ]);
  expect(r.summary).toBe(
    "Token estimate: Plain, reading the page 1,941; With Ashiato 15 (Plain, reading the page reads 1,926 more, +12840%).",
  );
});

test("every place the numbers appear says they are an estimate", () => {
  const r = tokenReport(RUNS);
  expect(r.label).toBe("estimate");
  expect(r.method).toMatch(/estimate/i);
  expect(r.summary).toMatch(/^Token estimate/);
  expect(r.summary).toContain("With Ashiato 15");
  expect(r.summary).toContain("Plain, reading the page 1,941 (saves 1,926, 99.2%)");
  const md = tokenReportMarkdown(r);
  expect(md).toMatch(/^# Token report \(estimate\)/);
  expect(md).toContain("Estimated tokens");
  expect(md).toContain("Reads each tool result, then one finish-tool result.");
  expect(md).toContain("| add_to_cart | 12 | 0 | 12 |");
  expect(md).toContain("| **Total** | 15 | 0 | **15** |");
});
