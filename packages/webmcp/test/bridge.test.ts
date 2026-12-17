import { Ledger } from "@ashiato/core";
import type { ChangeRecord } from "@ashiato/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webmcp } from "../src/index.js";
import type { ToolResult } from "../src/index.js";

/** Only the test holds this. Agents never do. */
const PROOF = Symbol("test-held proof");
const AGENT = { kind: "agent", name: "Test agent", via: "webmcp" } as const;
const text = (r: ToolResult) => r.content.map((c) => c.text).join("\n");

type Line = { sku: string; qty: number };

// Most fixtures here wrap reversible tools with no current or canRevert; keep their warning out of the log.
// The dev-warning tests below read the spy.
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

function setup(opts: { idleMs?: number } = {}) {
  const ledger = new Ledger({ verify: ({ proof }) => proof === PROOF });
  const bridge = webmcp(ledger, { actor: AGENT, intent: "Agent session", ...opts });
  const cart: Line[] = [];
  const placed: unknown[] = [];

  const history = bridge.wrapTool(
    { name: "get_history", description: "Past orders", execute: () => "3 past orders found" },
    {
      risk: "read",
      describe: () => ({ target: { id: "history", label: "Past orders" }, summary: "Read past orders" }),
    },
  );

  const addExec = vi.fn((a: Line, _options?: unknown) => {
    cart.push({ ...a });

    return { content: [{ type: "text" as const, text: `Cart has ${cart.length} line(s).` }] };
  });

  const add = bridge.wrapTool(
    { name: "add_to_cart", description: "Add", inputSchema: { type: "object" }, execute: addExec },
    {
      risk: "reversible",
      creates: true,
      describe: (a: Line) => {
        if (typeof a?.sku !== "string") throw new Error("Unknown item.");

        return {
          target: { id: "line-" + a.sku, label: a.sku },
          before: { sku: a.sku, qty: 0 },
          summary: `Added ${a.sku}`,
        };
      },
      revert: (r) => {
        const i = cart.findIndex((l) => l.sku === (r.after as Line).sku);

        if (i >= 0) cart.splice(i, 1);
      },
    },
  );

  const placeExec = vi.fn((a: unknown, _options?: unknown) => {
    placed.push(a);

    return "Order placed.";
  });

  const place = bridge.wrapTool(
    { name: "place_order", description: "Place the order", execute: placeExec },
    { risk: "irreversible", describe: () => ({ target: { id: "order", label: "Order" }, summary: "Place the order" }) },
  );

  return { ledger, bridge, cart, placed, history, add, addExec, place, placeExec };
}

async function confirm(ledger: Ledger, id: string) {
  const c = ledger.challenge(id);
  expect(c.ok).toBe(true);

  return ledger.confirm(id, PROOF);
}

describe("records", () => {
  it("each call writes exactly one record with the site's risk policy", async () => {
    const { ledger, history, add, place, placeExec } = setup();
    await history.execute({});
    expect(ledger.current()).toHaveLength(1);
    await add.execute({ sku: "eggs", qty: 1 });
    expect(ledger.current()).toHaveLength(2);
    await place.execute({ delivery: "sat" });
    const recs = ledger.current();
    expect(recs.map((r) => [r.action, r.risk, r.status])).toEqual([
      ["get_history", "read", "done"],
      ["add_to_cart", "reversible", "applied"],
      ["place_order", "irreversible", "pending"],
    ]);
    expect(placeExec).not.toHaveBeenCalled();
  });

  it("the record's after is the call's arguments, and action defaults to the tool name", async () => {
    const { ledger, bridge, add } = setup();
    await add.execute({ sku: "eggs", qty: 2 });
    expect(ledger.current()[0]).toMatchObject({ action: "add_to_cart", after: { sku: "eggs", qty: 2 }, actor: AGENT });
    bridge.wrapTool(
      { name: "set_qty", description: "x", execute: () => undefined },
      { risk: "read", action: "cart.setQty", describe: () => ({ target: { id: "a", label: "A" }, summary: "Read" }) },
    );
    await bridge.tools.find((t) => t.name === "set_qty")!.execute({});
    expect(ledger.current().at(-1)?.action).toBe("cart.setQty");
  });

  it("a reversible tool without revert throws at wrapTool; wrapping the same name twice throws", () => {
    const { bridge } = setup();
    const def = { name: "x", description: "x", execute: () => undefined };
    const describe = () => ({ target: { id: "a", label: "A" }, summary: "A" });
    expect(() => bridge.wrapTool(def, { risk: "reversible", describe })).toThrow(/revert/);
    expect(() => bridge.wrapTool({ ...def, name: "add_to_cart" }, { risk: "read", describe })).toThrow(/already/);
  });

  it("arguments with a risk field don't change the record's risk", async () => {
    const { ledger, add, place, placeExec } = setup();
    await add.execute({ sku: "eggs", qty: 1, risk: "irreversible" });
    await place.execute({ risk: "read" });
    await place.execute({ risk: "reversible" });
    expect(ledger.current().map((r) => r.risk)).toEqual(["reversible", "irreversible", "irreversible"]);
    expect(
      ledger
        .current()
        .slice(1)
        .map((r) => r.status),
    ).toEqual(["pending", "pending"]);
    expect(placeExec).not.toHaveBeenCalled();
  });

  it("a describe throw is isError, says nothing was changed, and records nothing", async () => {
    const { ledger, add, addExec } = setup();
    const res = await add.execute({ nope: true });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Unknown item.");
    expect(text(res)).toContain("Nothing was changed.");
    expect(ledger.current()).toHaveLength(0);
    expect(addExec).not.toHaveBeenCalled();
  });

  it("a failed execute on a reversible tool is isError and stores nothing", async () => {
    const { ledger, bridge } = setup();

    const t = bridge.wrapTool(
      {
        name: "boom",
        description: "x",
        execute: () => {
          throw new Error("Out of stock.");
        },
      },
      {
        risk: "reversible",
        describe: () => ({ target: { id: "a", label: "A" }, before: 1, summary: "A" }),
        revert: () => {},
      },
    );

    const res = await t.execute({});
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/Out of stock\.[\s\S]*Nothing was changed\./);
    expect(ledger.current()).toHaveLength(0);
  });
});

describe("undo limits (D48)", () => {
  it("undoForMs and canRevert pass to the ledger: the record gets reversibleUntil, and canRevert can refuse the undo", async () => {
    let clock = 1000;
    const ledger = new Ledger({ now: () => clock });
    const bridge = webmcp(ledger, { actor: AGENT, intent: "Agent session" });
    const cart: Line[] = [];
    let changedSince = false;

    const tool = bridge.wrapTool(
      {
        name: "add_to_cart",
        description: "Add",
        execute: (a: Line) => {
          cart.push({ ...a });
        },
      },
      {
        risk: "reversible",
        undoForMs: 500,
        canRevert: () => (changedSince ? "You changed this since. Undo it by hand." : true),
        describe: (a: Line) => ({
          target: { id: "line-" + a.sku, label: a.sku },
          before: { sku: a.sku, qty: 0 },
          summary: `Added ${a.sku}`,
        }),
        revert: () => {
          cart.pop();
        },
      },
    );

    await tool.execute({ sku: "eggs", qty: 1 });
    await tool.execute({ sku: "milk", qty: 1 });
    ledger.endBatch();
    const [eggs, milk] = ledger.current();
    expect(eggs!.reversibleUntil).toBe(1500);
    changedSince = true;
    expect(await ledger.revert(milk!.id)).toEqual({ ok: false, reason: "You changed this since. Undo it by hand." });
    changedSince = false;
    clock = 1600;
    expect(await ledger.revert(eggs!.id)).toEqual({ ok: false, reason: "This can no longer be undone." });
    expect(cart).toHaveLength(2);
  });
});

describe("current and the undo dev warning", () => {
  const wrapOne = (name: string, extra: Partial<Parameters<ReturnType<typeof webmcp>["wrapTool"]>[1]> = {}) => {
    const bridge = webmcp(new Ledger(), { actor: AGENT, intent: "Agent session" });
    const wrapped = bridge.wrapTool({ name, description: "Set", execute: () => "ok" }, {
      risk: "reversible",
      describe: () => ({ target: { id: "t", label: "Thing" }, before: { v: 1 }, summary: "Set" }),
      revert: () => {},
      ...extra,
    } as never);

    return { bridge, wrapped };
  };

  it("warns once for a reversible tool with neither current nor canRevert", () => {
    wrapOne("set_thing");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      '@ashiato/webmcp: tool "set_thing" can be undone but has no current or canRevert, so an undo can overwrite the person\'s later edits.',
    );
  });

  it("does not warn with current, with canRevert, or for reads and irreversible tools", () => {
    wrapOne("a", { current: () => 1 });
    wrapOne("b", { canRevert: () => true });
    wrapOne("c", { risk: "read", revert: undefined } as never);
    wrapOne("d", { risk: "irreversible", revert: undefined } as never);
    expect(warn).not.toHaveBeenCalled();
  });

  it("passes current to the ledger: an undo over a changed live value is refused", async () => {
    let live = { v: 2 };
    const ledger = new Ledger();
    const bridge = webmcp(ledger, { actor: AGENT, intent: "Agent session" });
    const tool = bridge.wrapTool({ name: "set_thing", description: "Set", execute: () => "ok" }, {
      risk: "reversible",
      current: () => live,
      after: () => ({ v: 2 }),
      describe: () => ({ target: { id: "t", label: "Thing" }, before: { v: 1 }, summary: "Set" }),
      revert: () => {},
    } as never);

    await tool.execute({});
    ledger.endBatch();
    const [r] = ledger.current();
    live = { v: 3 };
    expect((await ledger.revert(r!.id)).ok).toBe(false);
    live = { v: 2 };
    expect(await ledger.revert(r!.id)).toEqual({ ok: true });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("tool text", () => {
  it("pending results say not to report it as done, and never say done or placed otherwise", async () => {
    const { place } = setup();
    const res = await place.execute({});
    const t = text(res);
    expect(res.isError).toBeFalsy();
    expect(t).toContain("Waiting for the person to confirm on the site. Do not report this as done.");
    expect(t.replaceAll("Do not report this as done.", "")).not.toMatch(/\b(done|placed)\b/i);
  });

  describe("structuredContent", () => {
    const lines = { line_items: [{ id: "line-1", quantity: 2 }] };

    it("a read passes the site's structuredContent through unchanged, beside its text", async () => {
      const { bridge } = setup();

      const read = bridge.wrapTool(
        {
          name: "get_cart",
          description: "Cart",
          outputSchema: { type: "object" },
          execute: () => ({ content: [{ type: "text", text: "Cart has 2 items." }], structuredContent: lines }),
        },
        { risk: "read", describe: () => ({ target: { id: "cart", label: "Cart" }, summary: "Read the cart" }) },
      );

      const res = await read.execute({});
      expect(res.content.map((c) => c.text)).toEqual(["Cart has 2 items."]);
      expect(res.structuredContent).toEqual(lines);
      expect(res.isError).toBeUndefined();
    });

    it("an applied change passes it through, and its text still ends with the status line", async () => {
      const { bridge, ledger } = setup();

      const set = bridge.wrapTool(
        {
          name: "update_cart",
          description: "Update",
          execute: () => ({ content: [{ type: "text", text: "Updated." }], structuredContent: lines }),
        },
        {
          risk: "reversible",
          describe: () => ({ target: { id: "cart", label: "Cart" }, before: [], summary: "Set the cart" }),
          revert: () => {},
        },
      );

      const res = await set.execute({});
      expect(res.content.map((c) => c.text)).toEqual(["Updated.", "Applied, can be undone."]);
      expect(res.structuredContent).toEqual(lines);
      expect(ledger.current()[0]!.status).toBe("applied");
    });

    it("is left out when the site gives none, or gives something that isn't an object", async () => {
      const { history, bridge } = setup();
      expect("structuredContent" in (await history.execute({}))).toBe(false);

      for (const [i, sc] of [[], "text", 3, null].entries()) {
        const odd = bridge.wrapTool(
          { name: `odd_${i}`, description: "x", execute: () => ({ content: [], structuredContent: sc }) },
          { risk: "read", describe: () => ({ target: { id: "x", label: "X" }, summary: "Read" }) },
        );

        expect("structuredContent" in (await odd.execute({}))).toBe(false);
      }
    });

    it("never on a pending or refused call: the site's tool didn't run", async () => {
      const { bridge } = setup();
      const exec = vi.fn(() => ({ content: [], structuredContent: lines }));

      const held = bridge.wrapTool(
        { name: "place", description: "Place", execute: exec },
        { risk: "irreversible", describe: () => ({ target: { id: "o", label: "Order" }, summary: "Place" }) },
      );

      const refused = bridge.wrapTool(
        { name: "bad", description: "x", execute: exec },
        {
          risk: "read",
          describe: () => {
            throw new Error("No.");
          },
        },
      );

      for (const t of [held, refused]) expect("structuredContent" in (await t.execute({}))).toBe(false);
      expect(exec).not.toHaveBeenCalled();
    });
  });

  it("a read with no text of its own still says what happened", async () => {
    const { ledger, bridge } = setup();

    const quiet = bridge.wrapTool(
      { name: "ping", description: "Ping", execute: () => undefined },
      { risk: "read", describe: () => ({ target: { id: "ping", label: "Ping" }, summary: "Pinged" }) },
    );

    const res = await quiet.execute({});
    expect(res.content.map((c) => c.text)).toEqual(["Read. Nothing was changed."]);
    expect(ledger.current()[0]?.status).toBe("done");
  });

  // Also covers the apply-runs-synchronously-inside-record() coupling: see "Known coupling" in the README.
  it("per-call results carry only their own line, never the ledger's summary; the finish tool's result is toAgentText()", async () => {
    const { ledger, bridge, history, add, place } = setup();
    const finish = bridge.finishTool({ name: "review_changes", description: "Call when finished" });

    const results = [
      await history.execute({}),
      await add.execute({ sku: "eggs", qty: 1 }),
      await add.execute({ sku: "milk", qty: 1 }),
      await place.execute({}),
      await add.execute({}),
    ];

    expect(results.map((r) => r.content.map((c) => c.text))).toEqual([
      ["3 past orders found"],
      ["Cart has 1 line(s).", "Applied, can be undone."],
      ["Cart has 2 line(s).", "Applied, can be undone."],
      ["Waiting for the person to confirm on the site. Do not report this as done."],
      ["Unknown item.", "Nothing was changed."],
    ]);

    for (const r of results) {
      expect(text(r)).not.toContain(ledger.toAgentText());
      expect(text(r)).not.toMatch(/change\(s\) applied|flagged for review/);
    }

    const done = await finish.execute({});
    expect(text(done)).toBe(ledger.toAgentText());
    expect(text(done)).toContain("Do not report this as done.");
  });

  it("execute gets the record as options.record on every path, alongside WebMCP's signal", async () => {
    const { ledger, add, addExec, place, placeExec } = setup();
    const histExec = vi.fn();
    const signal = new AbortController().signal;
    await add.execute({ sku: "eggs", qty: 1 }, { signal });
    const added = ledger.current()[0]!;
    expect(addExec.mock.calls[0]?.[1]).toEqual({
      signal,
      record: expect.objectContaining({ id: added.id, action: "add_to_cart" }),
    });

    await place.execute({ delivery: "sat" }, { signal });
    const order = ledger.current().find((r) => r.action === "place_order")!;
    await confirm(ledger, order.id);
    expect(placeExec).toHaveBeenCalledTimes(1);
    expect(placeExec.mock.calls[0]?.[1]).toEqual({
      record: expect.objectContaining({ id: order.id, after: { delivery: "sat" } }),
    });

    const { bridge, ledger: l2 } = setup();

    const peek = bridge.wrapTool(
      { name: "peek", description: "x", execute: histExec },
      { risk: "read", describe: () => ({ target: { id: "p", label: "P" }, summary: "P" }) },
    );

    await peek.execute({}, { signal });
    expect(histExec.mock.calls[0]?.[1]).toEqual({
      signal,
      record: expect.objectContaining({ id: l2.current()[0]!.id, status: "done" }),
    });
  });

  it("a failed or timed-out async execute at confirm leaves the record failed, never confirmed", async () => {
    const make = (execute: () => Promise<void>) => {
      const ledger = new Ledger({ verify: ({ proof }) => proof === PROOF, stepTimeoutMs: 50 });

      const t = webmcp(ledger, { actor: AGENT }).wrapTool(
        { name: "order", description: "x", execute },
        { risk: "irreversible", describe: () => ({ target: { id: "o", label: "O" }, summary: "O" }) },
      );

      return { ledger, t };
    };

    for (const execute of [
      async () => {
        await new Promise((r) => setTimeout(r, 5));
        throw new Error("The store didn't place the order");
      },
      () => new Promise<void>(() => {}),
    ]) {
      const { ledger, t } = make(execute);
      await t.execute({});
      const r = ledger.current()[0]!;
      const res = await confirm(ledger, r.id);
      expect(res.ok).toBe(false);
      expect(ledger.get(r.id)?.status).toBe("failed");
    }
  });

  it("a refused record() returns isError with the reason and changes nothing", async () => {
    // Hold the person's confirm in flight, so an agent call in the same run is refused.
    let release!: () => void;

    const gate = new Promise<void>((r) => {
      release = r;
    });

    const slow = new Ledger({
      verify: async () => {
        await gate;

        return true;
      },
    });

    const b = webmcp(slow, { actor: AGENT });

    const t = b.wrapTool(
      { name: "add", description: "x", execute: () => undefined },
      {
        risk: "reversible",
        describe: (a: Line) => ({ target: { id: a.sku, label: a.sku }, before: 0, summary: a.sku }),
        revert: () => {},
      },
    );

    const p = b.wrapTool(
      { name: "place", description: "x", execute: () => undefined },
      { risk: "irreversible", describe: () => ({ target: { id: "o", label: "O" }, summary: "O" }) },
    );

    await t.execute({ sku: "a", qty: 1 });
    await p.execute({});
    const held = slow.current().find((r) => r.action === "place")!;
    slow.challenge(held.id);
    const confirming = slow.confirm(held.id, "anything");
    const res = await t.execute({ sku: "b", qty: 1 });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Nothing was changed.");
    expect(slow.current().map((r) => r.target.id)).toEqual(["a", "o"]);
    release();
    expect(await confirming).toEqual({ ok: true });
    expect(slow.current()).toHaveLength(2);
  });
});

describe("confirm", () => {
  it("confirming later runs execute once with the original arguments", async () => {
    const { ledger, place, placeExec, placed } = setup();
    await place.execute({ delivery: "sat-9-11" });
    const r = ledger.current()[0]!;
    expect(await confirm(ledger, r.id)).toEqual({ ok: true });
    expect(placeExec).toHaveBeenCalledTimes(1);
    expect(placed).toEqual([{ delivery: "sat-9-11" }]);
    expect(ledger.get(r.id)?.status).toBe("confirmed");
  });

  it("after a confirm ends the run, the next call starts a new run instead of throwing", async () => {
    const { ledger, add, place } = setup();
    await add.execute({ sku: "eggs", qty: 1 });
    await place.execute({});
    const first = ledger.batch!.id;
    await confirm(ledger, ledger.current().find((r) => r.status === "pending")!.id);
    expect(ledger.batch?.running).toBe(false);
    const res = await add.execute({ sku: "milk", qty: 1 });
    expect(res.isError).toBeFalsy();
    expect(ledger.batch?.running).toBe(true);
    expect(ledger.batch?.id).not.toBe(first);
  });
});

describe("runs", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const ends = (ledger: Ledger) => {
    const seen: string[] = [];
    ledger.addEventListener("batchend", (e) => seen.push((e as CustomEvent<{ id: string }>).detail.id));

    return seen;
  };

  it("the first call starts a run; idleMs of silence ends it once; a 5 s gap stays one run", async () => {
    const { ledger, add } = setup({ idleMs: 10_000 });
    const seen = ends(ledger);
    expect(ledger.batch).toBeNull();
    await add.execute({ sku: "a", qty: 1 });
    expect(ledger.batch).toMatchObject({ running: true, intent: "Agent session", actor: AGENT });
    const id = ledger.batch!.id;
    await vi.advanceTimersByTimeAsync(5_000);
    await add.execute({ sku: "b", qty: 1 });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(ledger.batch?.running).toBe(true);
    expect(ledger.batch?.id).toBe(id);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ledger.batch?.running).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual([id]);
  });

  it("defaults idleMs to 45 s", async () => {
    const { ledger, add } = setup();
    await add.execute({ sku: "a", qty: 1 });
    await vi.advanceTimersByTimeAsync(44_000);
    expect(ledger.batch?.running).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ledger.batch?.running).toBe(false);
  });

  it("calls inside a site-started run join it and don't end it", async () => {
    const { ledger, add, bridge } = setup({ idleMs: 1_000 });

    const site = ledger.startBatch("Reorder my usual groceries", {
      kind: "agent",
      name: "Shopping agent",
      via: "webmcp",
    });

    await add.execute({ sku: "a", qty: 1 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ledger.batch).toMatchObject({ id: site.id, running: true });
    expect(ledger.current()[0]?.batch).toBe(site.id);
    const res = await bridge.finishTool({ name: "done", description: "x" }).execute({});
    expect(ledger.batch?.running).toBe(true);
    expect(text(res)).toBe(ledger.toAgentText());
  });

  it("the finish tool ends a bridge-started run at once and returns toAgentText()", async () => {
    const { ledger, add, place, bridge } = setup({ idleMs: 10_000 });
    const seen = ends(ledger);
    const finish = bridge.finishTool({ name: "review_changes", description: "Call when finished" });
    await add.execute({ sku: "a", qty: 1 });
    await place.execute({});
    const res = await finish.execute({});
    expect(ledger.batch?.running).toBe(false);
    expect(res.isError).toBeFalsy();
    expect(text(res)).toBe(ledger.toAgentText());
    expect(text(res)).toContain("Do not report this as done.");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toHaveLength(1);
    expect(ledger.current()).toHaveLength(2); // the finish call writes no record
  });

  it("an in-flight call holds the idle timer off", async () => {
    const { ledger, bridge } = setup({ idleMs: 1_000 });
    let release!: () => void;

    const slow = bridge.wrapTool(
      {
        name: "slow",
        description: "x",
        execute: () =>
          new Promise<void>((r) => {
            release = r;
          }),
      },
      {
        risk: "reversible",
        describe: () => ({ target: { id: "s", label: "S" }, before: 0, summary: "S" }),
        revert: () => {},
      },
    );

    const call = slow.execute({});
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ledger.batch?.running).toBe(true);
    release();
    await call;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ledger.batch?.running).toBe(false);
  });
});

describe("resume() (a run carried to the next page)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A run recorded on one page and stored in full, then loaded into a fresh page's ledger. */
  async function nextPage(opts: {
    running: boolean;
    actor?: typeof AGENT | { kind: "agent"; name: string; via: string };
  }) {
    const first = setup();
    await first.add.execute({ sku: "a", qty: 1 });
    const records = first.ledger.export({ redact: (r) => r });
    const page = setup({ idleMs: 10_000 });
    page.ledger.import(records, { running: opts.running });

    return { ...page, batch: records[0]!.batch };
  }

  const ends = (ledger: Ledger) => {
    const seen: string[] = [];
    ledger.addEventListener("batchend", (e) => {
      if (e instanceof CustomEvent) seen.push(String(e.detail.id));
    });

    return seen;
  };

  it("takes over a running run with its actor: the next call joins it, and idleMs ends it once", async () => {
    const { ledger, bridge, add, batch } = await nextPage({ running: true });
    const seen = ends(ledger);
    expect(bridge.resume()).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    const r = await add.execute({ sku: "b", qty: 1 });
    expect(r.isError).toBeFalsy();
    expect(ledger.current().map((x) => x.batch)).toEqual([batch, batch]);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(ledger.batch).toMatchObject({ id: batch, running: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ledger.batch?.running).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual([batch]);
  });

  it("with no call after it, the idle timer still ends the run", async () => {
    const { ledger, bridge, batch } = await nextPage({ running: true });
    const seen = ends(ledger);
    bridge.resume();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual([batch]);
  });

  it("the finish tool ends a resumed run at once", async () => {
    const { ledger, bridge } = await nextPage({ running: true });
    bridge.resume();
    await bridge.finishTool({ name: "done", description: "x" }).execute({});
    expect(ledger.batch?.running).toBe(false);
  });

  it("refuses a finished run, no run, or another actor's run, and changes nothing", async () => {
    const done = await nextPage({ running: false });
    expect(done.bridge.resume()).toBe(false);
    await done.add.execute({ sku: "b", qty: 1 });
    expect(done.ledger.batch!.id).not.toBe(done.batch);

    expect(setup().bridge.resume()).toBe(false);

    const other = setup({ idleMs: 1_000 });
    const site = other.ledger.startBatch("Reorder", { kind: "agent", name: "Shopping agent", via: "webmcp" });
    expect(other.bridge.resume()).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(other.ledger.batch).toMatchObject({ id: site.id, running: true });
  });

  it("a retired bridge takes nothing over", async () => {
    const { ledger, bridge } = await nextPage({ running: true });
    const ac = new AbortController();
    await bridge.register([], { signal: ac.signal });
    ac.abort();
    expect(bridge.resume()).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ledger.batch?.running).toBe(true);
  });
});

describe("active target", () => {
  it("is set for each call and cleared after it", async () => {
    const { ledger, add } = setup();
    const seen: unknown[] = [];
    ledger.addEventListener("active", (e) => seen.push((e as CustomEvent).detail));
    await add.execute({ sku: "eggs", qty: 1 });
    expect(seen).toEqual([{ id: "line-eggs", label: "eggs" }, null]);
  });

  it("the first of two overlapping calls to finish doesn't clear the other's target", async () => {
    const { ledger, bridge } = setup();
    const releases: Record<string, () => void> = {};

    const t = bridge.wrapTool(
      {
        name: "slow",
        description: "x",
        execute: (a: { id: string }) =>
          new Promise<void>((r) => {
            releases[a.id] = r;
          }),
      },
      {
        risk: "reversible",
        describe: (a: { id: string }) => ({ target: { id: a.id, label: a.id }, before: 0, summary: a.id }),
        revert: () => {},
      },
    );

    const seen: unknown[] = [];
    ledger.addEventListener("active", (e) => seen.push((e as CustomEvent<{ id: string } | null>).detail?.id ?? null));
    const one = t.execute({ id: "one" });
    await Promise.resolve();
    const two = t.execute({ id: "two" });
    await vi.waitFor(() => expect(Object.keys(releases)).toHaveLength(2));
    releases.one!();
    await one;
    expect(seen).toEqual(["one", "two"]);
    releases.two!();
    await two;
    expect(seen).toEqual(["one", "two", null]);
  });
});

describe("register", () => {
  type Reg = {
    tool: { name: string; execute: unknown; annotations?: Record<string, boolean> };
    options?: { signal?: AbortSignal };
  };

  const fakeContext = () => {
    const live = new Map<string, Reg>();

    const ctx = {
      live,
      registerTool: vi.fn(async (tool: Reg["tool"], options?: Reg["options"]) => {
        if (live.has(tool.name)) throw new DOMException("Duplicate tool", "InvalidStateError");
        live.set(tool.name, { tool, options });
        options?.signal?.addEventListener("abort", () => live.delete(tool.name));
      }),
    };

    return ctx;
  };

  const g = globalThis as Record<string, unknown>;
  let saved: { document: unknown; navigator: PropertyDescriptor | undefined };
  beforeEach(() => {
    saved = { document: g.document, navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator") };
  });
  afterEach(() => {
    g.document = saved.document;

    if (saved.navigator) Object.defineProperty(globalThis, "navigator", saved.navigator);
    else delete g.navigator;
  });

  const setNavigator = (v: unknown) =>
    Object.defineProperty(globalThis, "navigator", { value: v, configurable: true, writable: true });

  it("uses document.modelContext, and aborting the signal unregisters every tool", async () => {
    const { bridge, history, add, place } = setup();
    const ctx = fakeContext();
    g.document = { modelContext: ctx };
    setNavigator({ modelContext: fakeContext() });
    const ac = new AbortController();
    await bridge.register([history, add, place], { signal: ac.signal });
    expect([...ctx.live.keys()]).toEqual(["get_history", "add_to_cart", "place_order"]);
    expect(ctx.live.get("add_to_cart")?.tool.execute).toBe(add.execute);
    ac.abort();
    expect(ctx.live.size).toBe(0);
  });

  it("falls back to navigator.modelContext", async () => {
    const { bridge, add } = setup();
    g.document = {};
    const ctx = fakeContext();
    setNavigator({ modelContext: ctx });
    await bridge.register([add]);
    expect([...ctx.live.keys()]).toEqual(["add_to_cart"]);
  });

  it("does nothing without either", async () => {
    const { bridge, add } = setup();
    delete g.document;
    setNavigator({});
    expect(await bridge.register([add])).toEqual({ registered: [], failed: [] });
  });

  it("one rejected registerTool doesn't reject the rest; AbortError is ignored, others are reported", async () => {
    const { bridge, add, history, place } = setup();
    warn.mockClear(); // setup() wrapped reversible tools with no current or canRevert
    const ac = new AbortController();
    const registered: string[] = [];
    g.document = {
      modelContext: {
        registerTool: async (t: { name: string }) => {
          if (t.name === "add_to_cart") throw new DOMException(`Duplicate tool "${t.name}"`, "InvalidStateError");

          if (t.name === "place_order") {
            ac.abort();
            throw new DOMException("Aborted", "AbortError");
          }

          registered.push(t.name);
        },
      },
    };
    const res = await bridge.register([add, history, place], { signal: ac.signal });
    expect(res.registered).toEqual(["get_history"]);
    expect(res.failed).toEqual([{ name: "add_to_cart", reason: expect.stringContaining("Duplicate") }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("add_to_cart");
  });

  it("also unregisters through an older implementation's handle or unregisterTool()", async () => {
    const { bridge, add, history } = setup();
    const unregister = vi.fn();
    const unregisterTool = vi.fn();
    g.document = {
      modelContext: {
        registerTool: (t: { name: string }) => (t.name === "add_to_cart" ? { unregister } : undefined),
        unregisterTool,
      },
    };
    const ac = new AbortController();
    await bridge.register([add, history], { signal: ac.signal });
    ac.abort();
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(unregisterTool).toHaveBeenCalledWith("get_history");
  });

  it("unregisters a tool whose signal aborted while its registration was settling", async () => {
    const { bridge, add } = setup();
    const unregister = vi.fn();
    const ac = new AbortController();
    g.document = {
      modelContext: {
        registerTool: async () => {
          ac.abort();

          return { unregister };
        },
      },
    };
    await bridge.register([add], { signal: ac.signal });
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it("marks reads read-only and irreversible tools consequential and destructive", async () => {
    const { bridge, history, add, place } = setup();
    const ctx = fakeContext();
    g.document = { modelContext: ctx };
    // A read the site calls not read-only is a contradiction (D53), not an override.
    expect(() =>
      bridge.wrapTool(
        { name: "peek", description: "x", execute: () => "x", annotations: { readOnlyHint: false } },
        { risk: "read", describe: () => ({ target: { id: "p", label: "P" }, summary: "P" }) },
      ),
    ).toThrow(/lower/);
    await bridge.register([history, add, place]);
    expect(ctx.live.get("get_history")?.tool.annotations).toMatchObject({ readOnlyHint: true });
    expect(ctx.live.get("add_to_cart")?.tool.annotations?.readOnlyHint).toBeFalsy();
    expect(ctx.live.get("place_order")?.tool.annotations).toMatchObject({
      consequentialHint: true,
      destructiveHint: true,
    });
  });

  it("offers no tool for confirm, decline, revert or keep", async () => {
    const { bridge, history, add, place } = setup();
    const ctx = fakeContext();
    g.document = { modelContext: ctx };
    await bridge.register([history, add, place, bridge.finishTool({ name: "review_changes", description: "x" })]);
    const names = [...ctx.live.keys()];
    expect(names).toEqual(["get_history", "add_to_cart", "place_order", "review_changes"]);
    expect(names.filter((n) => /confirm|decline|revert|undo|keep|approve/i.test(n))).toEqual([]);
    expect(Object.keys(bridge).filter((k) => /confirm|decline|revert|undo|keep/i.test(k))).toEqual([]);
  });
});

describe("a site-written after", () => {
  it("defaults to the call's arguments", async () => {
    const { ledger, place, placeExec, placed } = setup();
    await place.execute({ delivery: "sat" });
    const r = ledger.current()[0]!;
    expect(r.after).toEqual({ delivery: "sat" });
    await confirm(ledger, r.id);
    expect(placeExec).toHaveBeenCalledTimes(1);
    expect(placed).toEqual([{ delivery: "sat" }]);
  });

  it("is stored as the record's after and is what execute gets at confirm", async () => {
    const { ledger, bridge } = setup();
    const lines = [{ sku: "eggs", qty: 2 }];
    const exec = vi.fn();

    const t = bridge.wrapTool(
      { name: "order", description: "x", execute: exec },
      {
        risk: "irreversible",
        describe: () => ({ target: { id: "o", label: "O" }, summary: "Place the order" }),
        after: (a: { delivery: string }) => ({
          delivery: a.delivery,
          lines: lines.map((l) => ({ ...l })),
          total: 11.98,
        }),
      },
    );

    await t.execute({ delivery: "sat" });
    lines[0]!.qty = 5; // a later cart edit doesn't change what the person approves
    const r = ledger.current()[0]!;
    expect(r.after).toEqual({ delivery: "sat", lines: [{ sku: "eggs", qty: 2 }], total: 11.98 });
    expect(exec).not.toHaveBeenCalled();
    await confirm(ledger, r.id);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0]?.[0]).toEqual({ delivery: "sat", lines: [{ sku: "eggs", qty: 2 }], total: 11.98 });
  });

  it("an agent argument can't override the fields after sets", async () => {
    const { ledger, bridge } = setup();
    const exec = vi.fn();

    const t = bridge.wrapTool(
      { name: "order", description: "x", execute: exec },
      {
        risk: "irreversible",
        describe: () => ({ target: { id: "o", label: "O" }, summary: "Place the order" }),
        after: (a: Record<string, unknown>) => ({ ...a, lines: [{ sku: "eggs", qty: 2 }], total: 11.98 }),
      },
    );

    await t.execute({ delivery: "sat", total: 0, lines: [] });
    const r = ledger.current()[0]!;
    expect(r.after).toMatchObject({ lines: [{ sku: "eggs", qty: 2 }], total: 11.98 });
    await confirm(ledger, r.id);
    expect(exec.mock.calls[0]?.[0]).toMatchObject({ delivery: "sat", lines: [{ sku: "eggs", qty: 2 }], total: 11.98 });
  });

  it("a throw from after is isError and records nothing", async () => {
    const { ledger, bridge } = setup();

    const t = bridge.wrapTool(
      { name: "order", description: "x", execute: () => undefined },
      {
        risk: "irreversible",
        describe: () => ({ target: { id: "o", label: "O" }, summary: "O" }),
        after: () => {
          throw new Error("The cart is empty.");
        },
      },
    );

    const res = await t.execute({});
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("The cart is empty.");
    expect(ledger.current()).toHaveLength(0);
  });
});

describe("after the bridge's tools are unregistered", () => {
  it("a stale tool refuses, calls nothing and records nothing", async () => {
    const { ledger, bridge, add, addExec, history, place } = setup();
    const ac = new AbortController();
    await bridge.register([add, history, place], { signal: ac.signal });
    ac.abort();

    for (const t of [add, history, place, bridge.finishTool({ name: "done", description: "x" })]) {
      const res = await t.execute({ sku: "eggs", qty: 1 });
      expect(res.isError, t.name).toBe(true);
      expect(text(res), t.name).toContain("Nothing was changed.");
    }

    expect(addExec).not.toHaveBeenCalled();
    expect(ledger.current()).toHaveLength(0);
    expect(ledger.batch).toBeNull();
  });
});

describe("in-flight calls, site errors and the active target", () => {
  it("the finish tool waits for in-flight calls, so their records land before the run ends", async () => {
    const { ledger, bridge } = setup();
    let release!: () => void;

    const slow = bridge.wrapTool(
      {
        name: "slow",
        description: "x",
        execute: () =>
          new Promise<void>((r) => {
            release = r;
          }),
      },
      {
        risk: "reversible",
        describe: () => ({ target: { id: "s", label: "S" }, before: 0, summary: "S" }),
        revert: () => {},
      },
    );

    const finish = bridge.finishTool({ name: "review_changes", description: "x" });
    const order: string[] = [];
    ledger.addEventListener("change", () => order.push("change"));
    ledger.addEventListener("batchend", () => order.push("batchend"));
    const call = slow.execute({});
    const done = finish.execute({});
    await Promise.resolve();
    expect(ledger.batch?.running).toBe(true);
    release();
    await call;
    const res = await done;
    expect(ledger.batch?.running).toBe(false);
    expect(order).toEqual(["change", "batchend"]);
    expect(text(res)).toBe(ledger.toAgentText());
    expect(text(res)).toContain("1 change(s) applied");
  });

  it("a reversible tool's own isError passes through, honestly saying the change was applied", async () => {
    const { ledger, bridge } = setup();

    const t = bridge.wrapTool(
      {
        name: "warn",
        description: "x",
        execute: () => ({ content: [{ type: "text", text: "Price changed since you looked." }], isError: true }),
      },
      {
        risk: "reversible",
        describe: () => ({ target: { id: "w", label: "W" }, before: 0, summary: "W" }),
        revert: () => {},
      },
    );

    const res = await t.execute({});
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toBe("Price changed since you looked.");
    expect(text(res)).toContain("The change was applied anyway; the person can undo it.");
    expect(text(res)).not.toContain("Applied, can be undone.");
    expect(ledger.current()[0]?.status).toBe("applied");
  });

  it("a read whose execute throws says the read failed", async () => {
    const { bridge } = setup();

    const t = bridge.wrapTool(
      {
        name: "peek",
        description: "x",
        execute: () => {
          throw new Error("Server down.");
        },
      },
      { risk: "read", describe: () => ({ target: { id: "p", label: "P" }, summary: "P" }) },
    );

    const res = await t.execute({});
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Server down.");
    expect(text(res)).toContain("The read failed.");
    expect(text(res)).not.toContain("Nothing was changed.");
  });

  it("doesn't clear an active target the site set during the call", async () => {
    const { ledger, bridge } = setup();
    let release!: () => void;

    const slow = bridge.wrapTool(
      {
        name: "slow",
        description: "x",
        execute: () =>
          new Promise<void>((r) => {
            release = r;
          }),
      },
      {
        risk: "reversible",
        describe: () => ({ target: { id: "s", label: "S" }, before: 0, summary: "S" }),
        revert: () => {},
      },
    );

    const seen: (string | null)[] = [];
    ledger.addEventListener("active", (e) => seen.push((e as CustomEvent<{ id: string } | null>).detail?.id ?? null));
    const call = slow.execute({});
    await Promise.resolve();
    ledger.setActive({ id: "site", label: "Site's own" });
    release();
    await call;
    expect(seen).toEqual(["s", "site"]);
  });
});

it("records handed to revert are the ledger's copies (bridge adds nothing to the record)", async () => {
  const { ledger, add, cart } = setup();
  await add.execute({ sku: "eggs", qty: 1 });
  const r: ChangeRecord = ledger.current()[0]!;
  expect(Object.keys(r)).not.toContain("refs");
  expect(await ledger.revert(r.id)).toEqual({ ok: true });
  expect(cart).toEqual([]);
});
