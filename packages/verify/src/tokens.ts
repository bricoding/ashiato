// On hold (SPEC.md D60): the token report is kept and still works, but it is not part of the default
// test run. `pnpm test:on-hold` runs its tests.
/**
 * Token report: what an agent would read during a scripted run, as an estimate. No model, no
 * network, no tokenizer. The numbers are an estimate everywhere they appear; an exact count (a
 * tokenizer or the count-tokens API) is a later, opt-in addition before any public claim.
 *
 * Text: one token per four code points (`[...text]`), rounded up.
 * Images: Claude's own rule (vision docs, "How Claude resizes and pads images", checked 2026-11-22):
 * the image is scaled to the largest aspect-preserving size whose sides (padded to 28 px) fit the
 * tier's long edge and whose `ceil(w / 28) × ceil(h / 28)` patches fit the tier's token budget; that
 * patch count is its cost.
 */

/** Claude's image limits per resolution tier. High resolution: Claude 4.7 and later models. */
export const IMAGE_TIERS = {
  "high-resolution": { maxEdge: 2576, maxTokens: 4784 },
  standard: { maxEdge: 1568, maxTokens: 1568 },
} as const satisfies Record<string, { maxEdge: number; maxTokens: number }>;

export type ImageTier = keyof typeof IMAGE_TIERS;

const PATCH = 28;

/** Estimated tokens for text: `ceil(codePoints / 4)`. */
export function estimateTokens(text: string): number {
  return Math.ceil([...text].length / 4);
}

const patches = (w: number, h: number) => Math.ceil(w / PATCH) * Math.ceil(h / PATCH);

/** Round half to even, as the API does at exact .5 ties. */
function roundHalfEven(v: number): number {
  const f = Math.floor(v);

  if (v - f !== 0.5) return Math.round(v);

  return f % 2 === 0 ? f : f + 1;
}

/** The size Claude scales an image to before padding, `[width, height]` (unchanged if it fits). */
export function resizedImageSize(width: number, height: number, tier: ImageTier = "high-resolution"): [number, number] {
  const { maxEdge, maxTokens } = IMAGE_TIERS[tier];

  const fits = (w: number, h: number) =>
    Math.ceil(w / PATCH) * PATCH <= maxEdge && Math.ceil(h / PATCH) * PATCH <= maxEdge && patches(w, h) <= maxTokens;

  if (fits(width, height)) return [width, height];

  if (height > width) {
    const [h, w] = resizedImageSize(height, width, tier);

    return [w, h];
  }

  // Binary search along the long edge for the largest aspect-preserving size that fits.
  const aspect = width / height;
  const short = (long: number) => Math.max(roundHalfEven(long / aspect), 1);
  let lo = 1;
  let hi = width;

  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);

    if (fits(mid, short(mid))) lo = mid;
    else hi = mid;
  }

  return [lo, short(lo)];
}

/** Estimated tokens for an image of `width × height` px, after Claude's downscaling for `tier`. */
export function estimateImageTokens(width: number, height: number, tier: ImageTier = "high-resolution"): number {
  return patches(...resizedImageSize(width, height, tier));
}

/** One thing the agent reads: text (a tool result, an aria snapshot) or an image (a screenshot). */
export type TokenRead =
  | { kind: "text"; label: string; text: string }
  | { kind: "image"; label: string; width: number; height: number };

/** One step of a run (usually one tool call) and everything the agent reads because of it. */
export interface TokenStep {
  name: string;
  reads: TokenRead[];
}

export interface TokenRun {
  name: string;
  /** What this run's agent reads, in words, so a saving isn't read as Ashiato's alone. */
  model: string;
  steps: TokenStep[];
}

export interface StepEstimate {
  name: string;
  text: number;
  image: number;
  tokens: number;
}

export interface RunEstimate {
  name: string;
  model: string;
  steps: StepEstimate[];
  total: number;
}

/** `run`'s saving against `against`: positive when `run` reads less. `percent` is of `against`'s total, one decimal. */
export interface Saving {
  run: string;
  against: string;
  tokens: number;
  percent: number;
}

export interface TokenReport {
  label: "estimate";
  method: string;
  tier: ImageTier;
  runs: RunEstimate[];
  /** The first run against each of the others. */
  savings: Saving[];
  /** One line for a log. */
  summary: string;
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** Per-step and total estimates for each run, and the first run's saving against each of the others. */
export function tokenReport(runs: TokenRun[], opts: { tier?: ImageTier } = {}): TokenReport {
  const tier = opts.tier ?? "high-resolution";

  const estimates: RunEstimate[] = runs.map((run) => {
    const steps = run.steps.map((step) => {
      let text = 0;
      let image = 0;

      for (const r of step.reads) {
        if (r.kind === "text") text += estimateTokens(r.text);
        else image += estimateImageTokens(r.width, r.height, tier);
      }

      return { name: step.name, text, image, tokens: text + image };
    });

    return { name: run.name, model: run.model, steps, total: steps.reduce((t, s) => t + s.tokens, 0) };
  });

  const [subject, ...baselines] = estimates;

  const savings: Saving[] = subject
    ? baselines.map((b) => {
        const tokens = b.total - subject.total;

        return {
          run: subject.name,
          against: b.name,
          tokens,
          percent: b.total ? Math.round((tokens / b.total) * 1000) / 10 : 0,
        };
      })
    : [];

  const parts = estimates.map((r, i) => {
    const s = i ? savings[i - 1]! : undefined;

    if (!s) return `${r.name} ${fmt(r.total)}`;

    return `${r.name} ${fmt(r.total)} (${s.tokens >= 0 ? `saves ${fmt(s.tokens)}, ${s.percent}%` : `${s.run} reads ${fmt(-s.tokens)} more, +${-s.percent}%`})`;
  });

  return {
    label: "estimate",
    method: `Estimate, not a tokenizer count: text is ceil(code points / 4); images are Claude's ${tier}-tier downscale (long edge ${IMAGE_TIERS[tier].maxEdge} px, at most ${fmt(IMAGE_TIERS[tier].maxTokens)} tokens), then ceil(w / 28) × ceil(h / 28).`,
    tier,
    runs: estimates,
    savings,
    summary: `Token estimate: ${parts.join("; ")}.`,
  };
}

/** The report as Markdown, for a test attachment. */
export function tokenReportMarkdown(report: TokenReport): string {
  const out = ["# Token report (estimate)", "", report.method, "", report.summary, ""];

  for (const r of report.runs) {
    out.push(
      `## ${r.name}`,
      "",
      r.model,
      "",
      "| Step | Estimated tokens: text | Estimated tokens: images | Estimated tokens |",
      "| --- | --- | --- | --- |",
    );

    for (const s of r.steps) out.push(`| ${s.name} | ${fmt(s.text)} | ${fmt(s.image)} | ${fmt(s.tokens)} |`);
    const sum = (k: "text" | "image") => fmt(r.steps.reduce((t, s) => t + s[k], 0));
    out.push(`| **Total** | ${sum("text")} | ${sum("image")} | **${fmt(r.total)}** |`, "");
  }

  if (report.savings.length) {
    out.push(
      "## Savings (estimate)",
      "",
      "| Run | Against | Estimated tokens saved | % of baseline |",
      "| --- | --- | --- | --- |",
    );

    for (const s of report.savings) out.push(`| ${s.run} | ${s.against} | ${fmt(s.tokens)} | ${s.percent}% |`);
    out.push("");
  }

  return out.join("\n");
}
