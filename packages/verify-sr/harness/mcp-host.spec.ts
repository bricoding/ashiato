// The MCP host under the fake reader (plan step K, D52/D54): `runUnderScreenReader` against the sample
// MCP server's fake host. The status line plays the summary's role: the host draws it in its one live
// region, once per run (no reply is drawn here). The panel is in a sandboxed frame, so the walk goes into that frame
// (`Story.frame`). Not a screen-reader result: the real one is e2e/ under NVDA in CI.
import { expect, test } from "@playwright/test";
import type { Frame, FrameLocator, Page } from "@playwright/test";
import { statusLine } from "@ashiato/core";
import type { ChangeRecord, StatusText, Summary } from "@ashiato/core";
import { mcpAgent, panelHtml, statusOf, undoRun, wireHost } from "../../../examples/mcp-server/e2e/host/agent.js";
import type { ReviewView, ToolResult, ToolResultLike } from "../../../examples/mcp-server/e2e/host/agent.js";
import { normalise } from "../src/index.js";
import type { SrCheck } from "../src/index.js";
import { runUnderScreenReader } from "../src/run.js";
import type { SrReport, Story } from "../src/run.js";
import { fakeReader } from "./fake-reader.js";

const SITE = `http://localhost:${Number(process.env.ASHIATO_SR_HARNESS_MCP_PORT ?? 4325)}`;
const HOST = `http://localhost:${Number(process.env.ASHIATO_SR_HARNESS_MCP_HOST_PORT ?? 4326)}`;
const TOKEN = "sr-harness-mcp-token";
const SITE_NAME = "Fresh Market";
const FINISH = "review_cart_changes";

/** One agent run: a read, two reversible changes, a held order, then the finish tool. */
const RUN: [string, Record<string, unknown>][] = [
  ["get_order_history", { limit: 3 }],
  ["add_to_cart", { sku: "sourdough", qty: 1 }],
  ["add_to_cart", { sku: "eggs", qty: 1 }],
  ["place_order", { delivery: "sat-9-11" }],
  [FINISH, {}],
];

/** The sample site's words for the status line, written out here so the expectation doesn't come from the server's own code. */
const siteStatusText: StatusText = {
  pending: (n) =>
    n === 1
      ? `1 order is waiting for you to confirm on ${SITE_NAME}. It is not done.`
      : `${n} orders are waiting for you to confirm on ${SITE_NAME}. They are not done.`,
};

/** The status line the site should draw for these records, worked out from them alone (never from what was drawn or spoken). */
function statusFor(records: ChangeRecord[]): string {
  const count = (...s: string[]) => records.filter((r) => s.includes(r.status)).length;

  const summary: Summary = {
    applied: count("applied"),
    reverted: count("reverted"),
    flagged: records.filter((r) => r.flag && !r.reviewed && (r.status === "applied" || r.status === "pending")).length,
    reads: records.filter((r) => r.risk === "read").length,
    pending: count("pending", "confirming"),
    confirmed: count("confirmed"),
    declined: count("declined"),
    failed: count("failed"),
    expired: count("expired"),
    total: records.filter((r) => r.risk === "reversible").length,
    final: false, // no run here confirms anything
  };

  const first = records.find((r) => r.risk === "irreversible" && r.status === "pending");

  const where = first
    ? ` Confirm the ${summary.pending > 1 ? "first " : ""}order here: ${`${SITE}/confirm/${encodeURIComponent(first.id)}`}`
    : "";

  return statusLine(summary, siteStatusText) + where;
}

type FakeHostWindow = Window & {
  fakeHost: {
    mount(html: string, opts?: { dropMeta?: boolean }): Promise<void>;
    sendToolResult(result: unknown, tool?: string): Promise<void>;
  };
};

const quick = { settleMs: 2500, keySettleMs: 150 };

/** Every element that is, or acts as, a live region, in this frame's light and shadow trees. */
const liveRegions = (frame: Frame) =>
  frame.evaluate(() => {
    const sel = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]';

    const count = (root: ParentNode): number => {
      let n = root.querySelectorAll(sel).length;

      for (const el of root.querySelectorAll("*")) if (el.shadowRoot) n += count(el.shadowRoot);

      return n;
    };

    return count(document);
  });

/** The host page's deepest focused element (through shadow roots), as "tag#id", and whether the panel's frame holds focus. */
const focusNow = async (page: Page) => ({
  active: await page.evaluate(() => {
    let el = document.activeElement;

    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;

    return el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}` : "none";
  }),
  frame: await page
    .frames()
    .find((f) => f !== page.mainFrame())!
    .evaluate(() => document.hasFocus()),
});

/** The panel's buttons and links, by accessible name, from the browser's own accessibility tree. */
async function controls(frame: FrameLocator): Promise<{ buttons: string[]; links: string[] }> {
  const tree = await frame.locator("body").ariaSnapshot();

  const named = (role: string) =>
    [...tree.matchAll(new RegExp(`${role} "((?:[^"\\\\]|\\\\.)*)"`, "g"))].map((m) => m[1]!).sort();

  return { buttons: named("button"), links: named("link") };
}

/** The controls the panel should have for these records: no more, no fewer. A read-only panel keeps only its pinned entries. */
function expectedControls(records: ChangeRecord[], readOnly: boolean): { buttons: string[]; links: string[] } {
  const applied = records.filter((r) => r.risk === "reversible" && r.status === "applied");
  const held = records.filter((r) => r.risk === "irreversible" && r.status === "pending");
  // What needs the person is pinned at the top: a button that only jumps to its row, so a read-only panel has it too.
  const pinned = [...held, ...applied.filter((r) => r.flag && !r.reviewed)].map((r) => r.summary);
  const undo = readOnly ? [] : [...applied.map((r) => `Undo: ${r.summary}`), `Undo all ${applied.length} changes`];

  return {
    buttons: [...pinned, ...undo].sort(),
    links: [...held.map((r) => `Confirm on ${SITE_NAME}: ${r.summary}`), `Review and undo on ${SITE_NAME}`].sort(),
  };
}

test.describe.configure({ mode: "serial" });

interface FocusSample {
  after: string;
  active: string;
  frame: boolean;
}

interface Outcome {
  report: SrReport;
  results: ToolResult[];
  drawn: string;
  page: Page;
  errors: string[];
  focus: FocusSample[];
}

/** Runs the agent against the host variant `flag` (a query flag, or none) and walks the panel. */
async function runHost(page: Page, flag: string | null, opts: { dropMeta?: boolean } = {}): Promise<Outcome> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const client = await mcpAgent(SITE, TOKEN);
  const html = await panelHtml(client);
  await wireHost(page, client);
  const results: ToolResult[] = [];
  const focus: FocusSample[] = [];
  let drawn = "";

  const story: Story = {
    path: `${HOST}/${flag ? `?${flag}` : ""}`,
    ready: async (p) => {
      await p.waitForFunction(() => "fakeHost" in window);
      await p.evaluate(
        ([html, dropMeta]) =>
          (window as unknown as FakeHostWindow).fakeHost.mount(html as string, { dropMeta: !!dropMeta }),
        [html, opts.dropMeta],
      );
      await p.locator("#host-input").focus();
    },
    run: async ({ page }) => {
      for (const [name, args] of RUN) {
        const r = await client.callTool({ name, arguments: args });
        results.push(r);
        await page.evaluate(
          ([r, name]) => (window as unknown as FakeHostWindow).fakeHost.sendToolResult(r as never, name as string),
          [r, name],
        );
        focus.push({ after: name, ...(await focusNow(page)) });
      }

      drawn = (await page.locator("#host-status").textContent()) ?? "";
      focus.push({ after: "status line drawn", ...(await focusNow(page)) });
      await page.evaluate(
        (t) => (window as unknown as { __ashiSrAnnounce(t: string): void }).__ashiSrAnnounce(t),
        statusOf(results.at(-1) as ToolResultLike)!,
      );
    },
    records: async () =>
      (results.at(-1)!.structuredContent as { ashiato: ReviewView }).ashiato.records as ChangeRecord[],
    frame: (p) => p.frames().find((f) => f !== p.mainFrame())!,
    summaryFor: statusFor,
  };

  try {
    const report = await runUnderScreenReader(page, fakeReader(page), story, quick);

    return { report, results, drawn, page, errors, focus };
  } finally {
    if (results.length === RUN.length) await undoRun(client, results.at(-1)!);
    await client.close();
  }
}

const checks = (o: Outcome) => o.report.failures.map((f) => f.check);
const failureText = (o: Outcome) => JSON.stringify(o.report.failures, null, 2);
const spoken = (o: Outcome) => o.report.log.phrases.map((p) => p.text);
const panel = (o: Outcome) => o.page.frameLocator("iframe");

/** Where the person's focus was not: every sample where the host page's focus left the chat input, or the panel's frame has it. */
const focusLeaks = (o: Outcome) => o.focus.filter((f) => f.active !== "input#host-input" || f.frame);

/** Live regions: the host's one (none for a host that never speaks), and none in the panel. */
async function expectLiveRegions(o: Outcome, host: 0 | 1 = 1): Promise<void> {
  const [main, ...rest] = await Promise.all(o.page.frames().map(liveRegions));
  expect(main, "host page").toBe(host);
  expect(rest, "panel frame(s)").toEqual([0]);
}

const BROKEN: [string, string, SrCheck[]][] = [
  ["never speaks the status line", "silent", ["sr-summary-once"]],
  ["speaks the status line twice", "doubled", ["sr-summary-once"]],
  ["draws a wrong count", "wrongcount", ["sr-summary-once"]],
];

test("good host: the status line is spoken once after the run, and the walk reaches every Undo", async ({ page }) => {
  const o = await runHost(page, null);
  const { records } = (o.results.at(-1)!.structuredContent as { ashiato: ReviewView }).ashiato;
  expect(records.some((r) => r.risk === "reversible" && r.status === "applied")).toBe(true);
  expect(records.some((r) => r.risk === "irreversible" && r.status === "pending")).toBe(true);
  // The host drew the tool result's own status line, which also matches the one worked out from the records.
  const status = statusOf(o.results.at(-1) as ToolResultLike)!;
  expect(o.drawn).toBe(status);
  expect(o.drawn).toBe(statusFor(records));
  expect(o.drawn).toMatch(/It is not done\./);
  // A log that is empty or short of Undo phrases would pass the checks quietly, so count what was spoken.
  const phrases = spoken(o);
  expect(phrases.length).toBeGreaterThan(0);
  expect(phrases.filter((p) => normalise(p).includes(normalise(status)))).toHaveLength(1);
  const applied = records.filter((r) => r.status === "applied");
  expect(applied.length).toBeGreaterThan(0);
  expect(phrases.filter((p) => p.startsWith("Undo: "))).toHaveLength(applied.length);
  expect(checks(o), failureText(o)).toEqual([]);
  await expectLiveRegions(o);
  // The panel has exactly the controls the records call for: no confirm, decline, approve or anything else.
  expect(await controls(panel(o))).toEqual(expectedControls(records, false));
  // The agent's run never moved the person's focus: it stayed in the chat input after every result.
  expect(o.focus).toHaveLength(RUN.length + 1);
  expect(focusLeaks(o)).toEqual([]);
  expect(o.errors).toEqual([]);
});

for (const [what, flag, want] of BROKEN) {
  test(`host that ${what} fails exactly ${want.join(", ")}`, async ({ page }) => {
    const o = await runHost(page, flag);
    expect(spoken(o).length).toBeGreaterThan(0);
    expect(checks(o), failureText(o)).toEqual(want);
    await expectLiveRegions(o, flag === "silent" ? 0 : 1);
    expect(focusLeaks(o)).toEqual([]);
    expect(o.errors).toEqual([]);
  });
}

for (const [flag, what] of [
  ["steal", "focuses its status line"],
  ["stealframe", "focuses the panel's frame"],
] as const) {
  test(`host that ${what} on every result is caught by the focus check`, async ({ page }) => {
    const o = await runHost(page, flag);
    // Every result moved the person's focus; the speech itself is right, so no transcript check fails.
    expect(focusLeaks(o).map((f) => f.after)).toEqual(o.focus.map((f) => f.after));
    expect(checks(o), failureText(o)).toEqual([]);
    await expectLiveRegions(o);
    expect(o.errors).toEqual([]);
  });
}

test("host that speaks the status line on every tool call fails sr-silent-during-run", async ({ page }) => {
  const o = await runHost(page, "chatty");
  const failures = o.report.failures;
  // The chatter is each call's own status line, as it arrived: every result before the finish tool's.
  const before = o.results.slice(0, -1).map((r) => statusOf(r as ToolResultLike)!);
  expect(
    failures.map((f) => f.check),
    failureText(o),
  ).toEqual(["sr-silent-during-run"]);
  await expectLiveRegions(o);
  expect(focusLeaks(o)).toEqual([]);
  expect(failures[0]!.message).toBe(
    `The screen reader spoke during the run (only the summary at its end should be heard): ${before.map((t) => `"${t}"`).join(", ")}.`,
  );
  expect(o.errors).toEqual([]);
});

test("a panel with no capability (host drops _meta) is read-only: no Undo to hear, and transcriptCheck says so per record", async ({
  page,
}) => {
  const o = await runHost(page, null, { dropMeta: true });
  const { records } = (o.results.at(-1)!.structuredContent as { ashiato: ReviewView }).ashiato;
  const applied = records.filter((r) => r.status === "applied");
  expect(applied.length).toBeGreaterThan(0);
  expect(await controls(panel(o))).toEqual(expectedControls(records, true));
  await expectLiveRegions(o);
  expect(focusLeaks(o)).toEqual([]);
  expect(spoken(o).filter((p) => p.startsWith("Undo: "))).toHaveLength(0);
  // transcriptCheck owes an Undo for every applied record and can't tell the panel is read-only: it reports each.
  expect(
    o.report.failures.every((f) => f.check === "sr-undo-spoken"),
    failureText(o),
  ).toBe(true);
  expect(o.report.failures.map((f) => f.record).sort()).toEqual(applied.map((r) => r.id).sort());
  expect(o.errors).toEqual([]);
});

test("host that speaks the status line 100 ms before the run ends fails sr-summary-once and sr-silent-during-run", async ({
  page,
}) => {
  const o = await runHost(page, "early");
  const status = statusOf(o.results.at(-1) as ToolResultLike)!;
  // One utterance, one cause, two checks: heard during the run (chatter), so not heard after it (no summary).
  expect(checks(o), failureText(o)).toEqual(["sr-summary-once", "sr-silent-during-run"]);
  expect(o.report.failures[0]!.message).toContain("heard it 0 times");
  expect(o.report.failures[1]!.message).toBe(
    `The screen reader spoke during the run (only the summary at its end should be heard): "${status}".`,
  );
  expect(focusLeaks(o)).toEqual([]);
  await expectLiveRegions(o);
  expect(o.errors).toEqual([]);
});
