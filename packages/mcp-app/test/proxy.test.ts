import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Ledger } from "@ashiato/core";
import type { Actor, ChangeRecord } from "@ashiato/core";
import { APP_TOOLS, CAPABILITY_META, McpReviewSource, statusOf, viewOf, wireView } from "../src/index.js";
import type { ToolResultLike } from "../src/index.js";

const agent: Actor = { kind: "agent", name: "Shopping agent", via: "mcp" };
const TOKEN = "cap-token-1";

/** A stand-in for the server: a ledger, and the app-only tools answering with the ledger's own results. */
function fakeServer() {
  let n = 0;
  const ledger = new Ledger({ newId: () => `r${++n}` });
  ledger.register("cart.add", { risk: "reversible", creates: true, apply: () => {}, revert: () => {} });
  ledger.register("order.place", { risk: "irreversible", apply: () => {} });
  const view = () => ({ ashiato: { batch: ledger.batch, records: ledger.export(), summary: ledger.summary() } });
  const calls: { name: string; arguments?: Record<string, unknown> }[] = [];

  const app = {
    ontoolresult: undefined as ((r: ToolResultLike) => void) | undefined,
    openLink: vi.fn(async () => ({})),
    callServerTool: vi.fn(async (p: { name: string; arguments?: Record<string, unknown> }): Promise<ToolResultLike> => {
      calls.push(p);

      if (p.arguments?.token !== TOKEN)
        return {
          isError: true,
          content: [{ type: "text", text: "The review link has expired. Review and undo on the site." }],
          structuredContent: { capability: "refused" },
        };
      const id = p.arguments?.id as string;

      const result =
        p.name === APP_TOOLS.revert
          ? await ledger.revert(id)
          : p.name === APP_TOOLS.revertAll
            ? await ledger.revertAll()
            : undefined;

      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: result ? { ...view(), result } : view(),
        ...(result && !result.ok ? { isError: true } : {}),
      };
    }),
  };

  /** An agent tool's result as the host forwards it: the view, and (unless the host drops it) the capability in `_meta`. */
  const toolResult = (opts: { meta?: boolean; expiresAt?: number } = {}): ToolResultLike => ({
    content: [{ type: "text", text: "Applied, can be undone." }],
    structuredContent: view(),
    ...(opts.meta === false
      ? {}
      : {
          _meta: {
            [CAPABILITY_META]: {
              token: TOKEN,
              batch: ledger.batch!.id,
              expiresAt: opts.expiresAt ?? Date.now() + 5 * 60_000,
              actions: ["revert", "revert-all"],
            },
          },
        }),
  });

  return { ledger, app, calls, toolResult };
}

async function shop(s: ReturnType<typeof fakeServer>, end = true) {
  s.ledger.startBatch("Restock", agent);

  const tea = await s.ledger.record({
    action: "cart.add",
    target: { id: "line-tea", label: "Green tea" },
    before: { qty: 0 },
    after: { qty: 1 },
    summary: "Added green tea",
    flag: { reason: "Picked a brand" },
  });

  const order = await s.ledger.record({
    action: "order.place",
    target: { id: "order", label: "Order" },
    after: { lines: [] },
    summary: "Place the order",
  });

  if (end) s.ledger.endBatch();

  return { tea, order };
}

let s: ReturnType<typeof fakeServer>;
let source: McpReviewSource;

beforeEach(() => {
  s = fakeServer();
  source = new McpReviewSource(s.app);
});

afterEach(() => {
  source.dispose();
  vi.useRealTimers();
});

describe("hydrating", () => {
  it("mirrors batch, current() and summary() from a tool result's structuredContent", async () => {
    const { tea, order } = await shop(s);
    expect(source.batch).toBeNull();
    expect(source.hydrate(s.toolResult())).toBe(true);
    expect(source.batch!.id).toBe(s.ledger.batch!.id);
    expect(source.current().map((r) => r.id)).toEqual([tea.id, order.id]);
    expect(source.summary()).toEqual(s.ledger.summary());
    expect(source.get(tea.id)!.summary).toBe("Added green tea");
    // Copies: changing what it handed out changes nothing.
    source.current()[0]!.summary = "changed";
    expect(source.get(tea.id)!.summary).toBe("Added green tea");
  });

  it("dispatches batchstart, batchend and change for what changed", async () => {
    await shop(s, false);
    const seen: string[] = [];

    for (const t of ["change", "batchstart", "batchend"]) source.addEventListener(t, () => seen.push(t));
    source.hydrate(s.toolResult());
    expect(seen).toEqual(["batchstart", "change", "change"]);
    seen.length = 0;
    s.ledger.endBatch();
    source.hydrate(s.toolResult());
    expect(seen).toEqual(["batchend"]);
    seen.length = 0;
    source.hydrate(s.toolResult());
    expect(seen).toEqual([]);
  });

  it("ignores a result without a well-formed view", () => {
    expect(source.hydrate({ content: [{ type: "text", text: "hi" }] })).toBe(false);
    expect(source.hydrate({ structuredContent: { ashiato: { records: "no" } } })).toBe(false);
    expect(source.batch).toBeNull();
  });
});

describe("statusOf (D52)", () => {
  it("reads structuredContent.ashiato.status, and nothing else", () => {
    expect(
      statusOf({ structuredContent: { ashiato: { status: "1 order is waiting for you. It is not done." } } }),
    ).toBe("1 order is waiting for you. It is not done.");
    expect(statusOf({ structuredContent: { ashiato: { status: "" } } })).toBeNull();
    expect(statusOf({ structuredContent: { ashiato: { status: 3 } } })).toBeNull();
    expect(statusOf({ structuredContent: { status: "top level" } })).toBeNull();
    expect(statusOf({ content: [{ type: "text", text: "No changes." }] })).toBeNull();
    expect(statusOf(undefined)).toBeNull();
  });

  it("viewOf takes a view without status (an older server), and drops one that isn't text", () => {
    const base = { batch: null, records: [], summary: { applied: 0 } };
    const old = viewOf({ structuredContent: { ashiato: base } });
    expect(old).not.toBeNull();
    expect(old!.status).toBeUndefined();
    expect(viewOf({ structuredContent: { ashiato: { ...base, status: 3 } } })).toEqual(base);
    expect(viewOf({ structuredContent: { ashiato: { ...base, status: "No changes." } } })!.status).toBe("No changes.");
    // The proxy hydrates from it, too.
    expect(
      new McpReviewSource({ callServerTool: async () => ({}) }).hydrate({ structuredContent: { ashiato: base } }),
    ).toBe(true);
  });
});

describe("actions", () => {
  it("revert and revertAll call the right app tool with the token; there is no keep tool", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult());
    expect(Object.values(APP_TOOLS)).not.toContain("keep_change");
    expect("keep" in APP_TOOLS).toBe(false);
    expect(await source.revert(tea.id)).toEqual({ ok: true });
    expect(s.calls.map((c) => [c.name, c.arguments])).toEqual([[APP_TOOLS.revert, { id: tea.id, token: TOKEN }]]);
    s.calls.length = 0;
    s.ledger.startBatch("Again", agent);
    await s.ledger.record({
      action: "cart.add",
      target: { id: "line-rice", label: "Rice" },
      before: { qty: 0 },
      after: { qty: 1 },
      summary: "Added rice",
    });
    s.ledger.endBatch();
    source.hydrate(s.toolResult());
    expect(await source.revertAll()).toEqual({ ok: true, reverted: 1 });
    expect(s.calls.map((c) => [c.name, c.arguments])).toEqual([[APP_TOOLS.revertAll, { token: TOKEN }]]);
  });

  it("a refusal comes back as ok: false with the ledger's reason", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult());
    await source.revert(tea.id);
    const again = await source.revert(tea.id);
    expect(again.ok).toBe(false);
    expect((again as { reason: string }).reason).toBe(((await s.ledger.revert(tea.id)) as { reason: string }).reason);
  });

  it("a tool error without a result comes back as ok: false with its text", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult());
    s.app.callServerTool.mockResolvedValueOnce({
      isError: true,
      content: [{ type: "text", text: "The review link has expired." }],
    });
    expect(await source.revert(tea.id)).toEqual({ ok: false, reason: "The review link has expired." });
    s.app.callServerTool.mockRejectedValueOnce(new Error("host gone"));
    const r = await source.revert(tea.id);
    expect(r.ok).toBe(false);
  });

  it("keep is the site's: refused here without any call, even with a token", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult());
    const r = await source.keep(tea.id);
    expect(r.ok).toBe(false);
    expect((r as { reason: string }).reason).toMatch(/site/);
    expect(s.app.callServerTool).not.toHaveBeenCalled();
  });

  it("a token the server refuses (a restart, clock skew) drops it: read-only, a mode event, no more calls", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult());
    const modes: boolean[] = [];
    source.addEventListener("mode", () => modes.push(source.writable));
    s.app.callServerTool.mockResolvedValueOnce({
      isError: true,
      content: [{ type: "text", text: "Expired." }],
      structuredContent: { capability: "refused" },
    });
    expect((await source.revert(tea.id)).ok).toBe(false);
    expect(source.writable).toBe(false);
    expect(source.stale).toBe(true);
    expect(modes).toEqual([false]);
    expect((await source.revert(tea.id)).ok).toBe(false);
    await source.refresh();
    expect(s.app.callServerTool).toHaveBeenCalledTimes(1);
    // A refused review_state does the same.
    const other = new McpReviewSource(s.app);
    other.hydrate(s.toolResult());
    s.app.callServerTool.mockResolvedValueOnce({
      isError: true,
      content: [{ type: "text", text: "Expired." }],
      structuredContent: { capability: "refused" },
    });
    await other.refresh();
    expect(other.writable).toBe(false);
    other.dispose();
  });

  it("challenge, confirm and decline are refused without any call", async () => {
    const { order } = await shop(s);
    source.hydrate(s.toolResult());

    for (const r of [
      await source.challenge(order.id),
      await source.confirm(order.id, { any: "proof" }),
      await source.decline(order.id),
    ]) {
      expect(r.ok).toBe(false);
      expect((r as { reason: string }).reason).toMatch(/site/);
    }

    expect(s.app.callServerTool).not.toHaveBeenCalled();
  });

  it("updates the mirror and dispatches change before an action resolves", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult());
    let seenStatus: string | undefined;
    source.addEventListener("change", (e) => {
      seenStatus = ((e as CustomEvent).detail as ChangeRecord).status;
    });
    const p = source.revert(tea.id);
    expect(seenStatus).toBeUndefined();
    await p;
    expect(seenStatus).toBe("reverted");
    expect(source.get(tea.id)!.status).toBe("reverted");
  });
});

describe("read-only", () => {
  it("no token (a host that drops _meta) means read-only: no calls, a reason naming the site", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult({ meta: false }));
    expect(source.writable).toBe(false);
    expect(source.stale).toBe(false);

    for (const r of [await source.revert(tea.id), await source.keep(tea.id), await source.revertAll()]) {
      expect(r.ok).toBe(false);
      expect((r as { reason: string }).reason).toMatch(/site/);
    }

    expect(s.app.callServerTool).not.toHaveBeenCalled();
  });

  it("an expired token means read-only, and the switch fires a mode event when it expires", async () => {
    vi.useFakeTimers();
    const { tea } = await shop(s);
    const modes: boolean[] = [];
    source.addEventListener("mode", () => modes.push(source.writable));
    source.hydrate(s.toolResult({ expiresAt: Date.now() + 1000 }));
    expect(source.writable).toBe(true);
    expect(modes).toEqual([true]);
    vi.advanceTimersByTime(1001);
    expect(source.writable).toBe(false);
    expect(modes).toEqual([true, false]);
    expect(source.stale).toBe(true);
    expect((await source.revert(tea.id)).ok).toBe(false);
    expect(s.app.callServerTool).not.toHaveBeenCalled();
  });

  it("a token for another batch than the view's is read-only", async () => {
    await shop(s);
    const old = s.toolResult();
    s.ledger.startBatch("Next", agent);
    const next = s.toolResult({ meta: false });
    source.hydrate(old);
    source.hydrate(next);
    expect(source.writable).toBe(false);
  });
});

describe("keeping fresh", () => {
  it("wireView calls review_state on load (the first tool result) and when the view becomes visible again", async () => {
    await shop(s);
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const element = { setAttribute: vi.fn(), removeAttribute: vi.fn(), refresh: vi.fn() };
    wireView({ app: s.app, source, element, doc });
    expect(element.setAttribute).toHaveBeenLastCalledWith("actions", "none");
    expect(s.calls).toEqual([]);
    s.app.ontoolresult!(s.toolResult());
    await vi.waitFor(() => expect(s.calls.map((c) => c.name)).toEqual([APP_TOOLS.state]));
    expect(s.calls[0]!.arguments).toEqual({ token: TOKEN });
    // Writable: Undo and Undo all, never Keep (keep is the site's).
    expect(element.setAttribute).toHaveBeenLastCalledWith("actions", "undo");
    expect(element.removeAttribute).not.toHaveBeenCalled();
    expect(element.refresh).toHaveBeenCalled();
    s.app.ontoolresult!(s.toolResult());
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(s.calls).toHaveLength(1);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(s.calls.map((c) => c.name)).toEqual([APP_TOOLS.state, APP_TOOLS.state]));
  });

  it("wireView calls review_state on mount when the source already holds a valid token", async () => {
    await shop(s);
    source.hydrate(s.toolResult());
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    wireView({ app: s.app, source, element: { setAttribute: vi.fn(), removeAttribute: vi.fn() }, doc });
    await vi.waitFor(() => expect(s.calls.map((c) => c.name)).toEqual([APP_TOOLS.state]));
  });

  it("review_state replaces a stale view (an undo done on the site)", async () => {
    const { tea } = await shop(s);
    source.hydrate(s.toolResult());
    await s.ledger.revert(tea.id);
    expect(source.get(tea.id)!.status).toBe("applied");
    await source.refresh();
    expect(source.get(tea.id)!.status).toBe("reverted");
  });

  it("without a token, refresh makes no call", async () => {
    await shop(s);
    source.hydrate(s.toolResult({ meta: false }));
    await source.refresh();
    expect(s.app.callServerTool).not.toHaveBeenCalled();
  });
});
