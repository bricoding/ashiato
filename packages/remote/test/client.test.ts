import { afterEach, describe, expect, expectTypeOf, it } from "vitest";
import type { ChangeRecord, HumanDetail, Ledger } from "@ashiato/core";
import type { LedgerSource } from "@ashiato/elements";
import { remoteLedger } from "../src/client.js";
import type { RemoteLedger } from "../src/client.js";
import type { RemoteHandler } from "../src/server.js";
import { add, agent, ORIGIN, PREFIX, PROOF, run, site } from "./helpers.js";

/** fetch as the person's page in a browser would send it: same origin, with the session cookie. */
function pageFetch(handle: RemoteHandler, sid = "a", hook?: (req: Request) => void): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("sec-fetch-site", "same-origin");

    if ((init?.method ?? "GET") !== "GET") headers.set("origin", ORIGIN);
    headers.set("cookie", `sid=${sid}`);
    const req = new Request(new URL(String(input), ORIGIN), { ...init, headers });
    hook?.(req);

    return (await handle(req)) ?? new Response("Not found", { status: 404 });
  };
}

const open: RemoteLedger[] = [];

afterEach(() => {
  while (open.length) open.pop()!.close();
});

async function page(handle: RemoteHandler, sid = "a", hook?: (req: Request) => void) {
  const r = remoteLedger(`${ORIGIN}${PREFIX}`, { fetch: pageFetch(handle, sid, hook) });
  open.push(r);
  await r.ready;

  return r;
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function heard(source: EventTarget, types = ["change", "batchstart", "batchend", "human", "active"]) {
  const out: { type: string; detail: unknown }[] = [];

  for (const t of types) source.addEventListener(t, (e) => out.push({ type: t, detail: (e as CustomEvent).detail }));

  return out;
}

const noValues = (r: ChangeRecord) => {
  const o = r as unknown as Record<string, unknown>;

  return !("before" in o) && !("after" in o) && !("refs" in o);
};

it("is a LedgerSource (type check)", () => {
  expectTypeOf<RemoteLedger>().toExtend<LedgerSource>();
});

describe("mirror", () => {
  it("starts from the server's state: batch, current(), summary() and get()", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { eggs } = await run(ledger);
    const r = await page(handle);
    expect(r.batch).toEqual(ledger.batch);
    expect(r.current()).toEqual(ledger.export());
    expect(r.summary()).toEqual(ledger.summary());
    expect(r.get(eggs.id)).toEqual(ledger.export().find((x) => x.id === eggs.id));
    expect(r.get("nope")).toBeUndefined();
    // Copies, as the ledger's are.
    r.current()[0]!.summary = "changed";
    expect(r.current()[0]!.summary).toBe("Added Free-range eggs");
  });

  it("before any state it is empty", () => {
    const { handle } = site();
    const r = remoteLedger(`${ORIGIN}${PREFIX}`, { fetch: pageFetch(handle) });
    open.push(r);
    expect(r.batch).toBeNull();
    expect(r.current()).toEqual([]);
    expect(r.summary().total).toBe(0);
  });

  it("re-dispatches the server's events, with its state already updated when each fires", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const r = await page(handle);
    const seen: { type: string; total: number; running: boolean | undefined }[] = [];

    for (const t of ["change", "batchstart", "batchend", "active"]) {
      r.addEventListener(t, () => seen.push({ type: t, total: r.current().length, running: r.batch?.running }));
    }

    const events = heard(r);
    ledger.startBatch("Reorder", agent);
    await ledger.record(add("eggs", "Free-range eggs"));
    ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
    ledger.endBatch();
    await tick();
    expect(seen).toEqual([
      { type: "batchstart", total: 0, running: true },
      { type: "change", total: 1, running: true },
      { type: "active", total: 1, running: true },
      { type: "batchend", total: 1, running: false },
    ]);
    const change = events.find((e) => e.type === "change")!.detail as ChangeRecord;
    expect(noValues(change)).toBe(true);
    expect(events.find((e) => e.type === "active")!.detail).toEqual({ id: "line-eggs", label: "Free-range eggs" });
  });
});

describe("actions", () => {
  it("revert resolves with the server's result after its change and human events have fired here", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { eggs } = await run(ledger);

    // The stream lags behind the action's reply, as it can over a network.
    const lagging: typeof fetch = async (input, init) => {
      const res = await pageFetch(handle)(input, init);

      if (!String(input).endsWith("/events") || !res.body) return res;

      const lag = new TransformStream<Uint8Array, Uint8Array>({
        transform: async (chunk, c) => {
          await tick(20);
          c.enqueue(chunk);
        },
      });

      return new Response(res.body.pipeThrough(lag), { status: res.status, headers: res.headers });
    };

    const r = remoteLedger(`${ORIGIN}${PREFIX}`, { fetch: lagging });
    open.push(r);
    await r.ready;
    const events = heard(r, ["change", "human"]);
    const res = await r.revert(eggs.id);
    expect(res).toEqual({ ok: true });
    expect(events.map((e) => e.type)).toEqual(["change", "change", "human"]);
    expect((events[2]!.detail as HumanDetail).kind).toBe("revert");
    expect(r.get(eggs.id)!.status).toBe("reverted");
    expect(ledger.get(eggs.id)!.status).toBe("reverted");
  });

  it("keep, decline and revertAll go to the server ledger; refusals pass through unchanged", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    let { eggs, o } = await run(ledger, true);
    const r = await page(handle);
    expect(await r.keep(eggs.id)).toEqual({ ok: true });
    expect(r.get(eggs.id)!.reviewed).toBe(true);
    expect(await r.keep(eggs.id)).toEqual(ledger.keep(eggs.id));
    expect(await r.decline(o.id)).toEqual({ ok: true });
    expect(r.get(o.id)!.status).toBe("declined");
    expect(await r.decline(o.id)).toEqual(ledger.decline(o.id));
    expect(await r.revert("nope")).toEqual(await ledger.revert("nope"));
    ({ eggs } = await run(ledger));
    await tick();
    expect(await r.revertAll()).toEqual({ ok: true, reverted: 1 });
    expect(await r.revertAll()).toEqual(await ledger.revertAll());
  });

  it("confirm needs a challenge and a proof the server's verify accepts", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { o } = await run(ledger);
    const r = await page(handle);
    expect((await r.confirm(o.id, PROOF)).ok).toBe(false); // no challenge yet
    const c = await r.challenge(o.id);
    expect(c.ok).toBe(true);

    for (const proof of [undefined, true, "user-verification", { verified: true }]) {
      expect((await r.confirm(o.id, proof)).ok).toBe(false);
    }

    expect(ledger.get(o.id)!.status).toBe("pending");
    await r.challenge(o.id);
    expect(await r.confirm(o.id, PROOF)).toEqual({ ok: true });
    expect(r.get(o.id)!.status).toBe("confirmed");
  });

  it("an HTTP refusal or a network error is an ok: false result, never a throw", async () => {
    const { handle, ledgerOf, deny } = site();
    const { eggs } = await run(ledgerOf("a"));
    const r = await page(handle);
    deny();
    const res = await r.revert(eggs.id);
    expect(res.ok).toBe(false);
    expect((res as { reason: string }).reason).toMatch(/\S/);
    expect(await r.revertAll()).toMatchObject({ ok: false, reverted: 0 });
    expect((await r.challenge(eggs.id)).ok).toBe(false);

    const broken = remoteLedger(`${ORIGIN}${PREFIX}`, {
      fetch: async () => {
        throw new TypeError("offline");
      },
      retryMs: 10_000,
    });

    open.push(broken);
    expect((await broken.keep("x")).ok).toBe(false);
  });

  it("sends the custom header and JSON on actions, and never an Authorization header", async () => {
    const { handle, ledgerOf } = site();
    const { eggs } = await run(ledgerOf("a"));
    const reqs: Request[] = [];
    const r = await page(handle, "a", (req) => reqs.push(req));
    await r.keep(eggs.id);
    await r.revert(eggs.id);
    expect(reqs.length).toBeGreaterThanOrEqual(3);

    for (const q of reqs) {
      expect(q.headers.get("x-ashiato")).toBe("1");
      expect(q.headers.has("authorization")).toBe(false);
      expect(q.credentials).toBe("same-origin");
    }

    for (const q of reqs.filter((q) => q.method === "POST"))
      expect(q.headers.get("content-type")).toBe("application/json");
  });
});

describe("pages and sessions", () => {
  it("two pages of one session see each other's actions; a page of another session sees nothing", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    ledgerOf("b");
    const { eggs } = await run(ledger);
    const one = await page(handle, "a");
    const two = await page(handle, "a");
    const other = await page(handle, "b");
    const onTwo = heard(two, ["human"]);
    const onOther = heard(other);
    await one.revert(eggs.id);
    await tick();
    expect(onTwo.map((e) => (e.detail as HumanDetail).kind)).toEqual(["revert"]);
    expect(two.get(eggs.id)!.status).toBe("reverted");
    expect(other.current()).toEqual([]);
    expect(onOther).toEqual([]);
    expect((await other.revert(eggs.id)).ok).toBe(false);
  });

  it("reconnects after the stream drops and catches up from a fresh snapshot", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { eggs } = await run(ledger);
    const controllers: AbortController[] = [];

    const r = remoteLedger(`${ORIGIN}${PREFIX}`, {
      retryMs: 10,
      fetch: async (input, init) => {
        const c = new AbortController();
        init?.signal?.addEventListener("abort", () => c.abort());

        if (String(input).endsWith("/events")) controllers.push(c);

        return pageFetch(handle)(input, { ...init, signal: c.signal });
      },
    });

    open.push(r);
    await r.ready;
    const events = heard(r, ["change"]);
    controllers[0]!.abort(); // the connection drops
    await tick(1);
    await ledger.revert(eggs.id); // missed while down
    await tick(60);
    expect(controllers.length).toBeGreaterThanOrEqual(2);
    expect(r.get(eggs.id)!.status).toBe("reverted");
    expect(events.some((e) => (e.detail as ChangeRecord).id === eggs.id)).toBe(true);
  });

  /** A client whose stream can be dropped, and whose requests go to `to()` (swap it to "restart" the server). */
  function droppable(to: () => RemoteHandler, retryMs = 10) {
    const controllers: AbortController[] = [];

    const r = remoteLedger(`${ORIGIN}${PREFIX}`, {
      retryMs,
      fetch: async (input, init) => {
        const c = new AbortController();
        init?.signal?.addEventListener("abort", () => c.abort());

        if (String(input).endsWith("/events")) controllers.push(c);

        return pageFetch(to())(input, { ...init, signal: c.signal });
      },
    });

    open.push(r);

    return { r, drop: () => controllers.at(-1)!.abort(), streams: () => controllers.length };
  }

  it("after the server's hub restarts (a new epoch, seq from 0), it resyncs and keeps following", async () => {
    const first = site();
    const before = first.ledgerOf("a");
    const second = site();
    const after = second.ledgerOf("a");
    let current = first.handle;
    const { r, drop } = droppable(() => current);
    await r.ready;
    await run(before);
    await run(before); // the page's seq is now well past what the new hub will start at
    await tick();
    current = second.handle; // the server restarted with a fresh ledger for this session
    drop();
    const { eggs } = await run(after);
    await tick(60);
    expect(r.get(eggs.id)?.status).toBe("applied");
    expect(r.current().map((x) => x.id)).toEqual(after.export().map((x) => x.id));
    const humans = heard(r, ["human"]);
    expect(await r.revert(eggs.id)).toEqual({ ok: true });
    expect(humans).toHaveLength(1);
    expect(r.get(eggs.id)!.status).toBe("reverted");
  });

  it("a run that ends while the stream is down still gets exactly one batchend", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { r, drop } = droppable(() => handle);
    await r.ready;
    const ends = heard(r, ["batchend"]);
    ledger.startBatch("Reorder", agent);
    await ledger.record(add("eggs", "Free-range eggs"));
    await tick();
    drop();
    await tick(1);
    ledger.endBatch(); // missed
    await tick(60);
    expect(ends).toHaveLength(1);
    expect((ends[0]!.detail as { running: boolean }).running).toBe(false);
    // And a reconnect with nothing new sends none.
    drop();
    await tick(60);
    expect(ends).toHaveLength(1);
  });

  it("a run replaced by another while the stream is down: batchend for the old, batchstart for the new", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { r, drop } = droppable(() => handle);
    await r.ready;
    const first = ledger.startBatch("First", agent);
    await tick();
    const events = heard(r, ["batchend", "batchstart"]);
    drop();
    await tick(1);
    const second = ledger.startBatch("Second", agent); // ends the first one
    await tick(60);
    expect(events.map((e) => [e.type, (e.detail as { id: string }).id])).toEqual([
      ["batchend", first.id],
      ["batchstart", second.id],
    ]);
  });
});

describe("timeouts and refusals", () => {
  it("an action the site doesn't answer in time is ok: false with a reason", async () => {
    const { handle, ledgerOf } = site();
    const { eggs } = await run(ledgerOf("a"));

    const r = remoteLedger(`${ORIGIN}${PREFIX}`, {
      actionTimeoutMs: 50,
      fetch: async (input, init) => {
        if (init?.method !== "POST") return pageFetch(handle)(input, init);

        return new Promise<Response>((_, no) => init.signal?.addEventListener("abort", () => no(init.signal!.reason)));
      },
    });

    open.push(r);
    await r.ready;
    const t = Date.now();
    const res = await r.revert(eggs.id);
    expect(Date.now() - t).toBeLessThan(1000);
    expect(res.ok).toBe(false);
    expect((res as { reason: string }).reason).toMatch(/in time/);
  });

  it("stops the stream on 401 or 403, and ready settles", async () => {
    for (const status of [401, 403]) {
      let calls = 0;

      const r = remoteLedger(`${ORIGIN}${PREFIX}`, {
        retryMs: 5,
        fetch: async () => {
          calls++;

          return new Response("{}", { status });
        },
      });

      open.push(r);
      await expect(r.ready).rejects.toThrow(/refused/i);
      await tick(60);
      expect(calls).toBe(1);
    }
  });

  it("backs off when the stream keeps failing", async () => {
    let calls = 0;

    const r = remoteLedger(`${ORIGIN}${PREFIX}`, {
      retryMs: 10,
      fetch: async () => {
        calls++;
        throw new TypeError("offline");
      },
    });

    open.push(r);
    r.ready.catch(() => {});
    await tick(320); // 10 ms apart every time would be ~30 tries
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(calls).toBeLessThanOrEqual(7);
  });
});

describe("closing", () => {
  it("close() stops the stream: no more events", async () => {
    const { handle, ledgerOf } = site();
    const ledger: Ledger = ledgerOf("a");
    const r = await page(handle);
    const events = heard(r);
    r.close();
    ledger.startBatch("x", agent);
    await tick();
    expect(events).toEqual([]);
  });
});
