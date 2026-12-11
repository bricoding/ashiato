import { describe, expect, it } from "vitest";
import { redactValues } from "@ashiato/core";
import type { ChangeRecord } from "@ashiato/core";
import { PERSON_ROUTES, READ_ROUTES } from "../src/wire.js";
import type { Snapshot, StreamMessage } from "../src/wire.js";
import { act, add, agent, browser, ORIGIN, PREFIX, PROOF, readStream, run, site } from "./helpers.js";

const ROUTES = [...READ_ROUTES, ...PERSON_ROUTES];

const noValues = (r: ChangeRecord) => {
  const o = r as unknown as Record<string, unknown>;

  return !("before" in o) && !("after" in o) && !("refs" in o) && !("operator" in r.actor);
};

describe("routing", () => {
  it("answers null outside its prefix, so a site can chain handlers", async () => {
    const { handle } = site();
    expect(await handle(new Request(`${ORIGIN}/elsewhere/state`))).toBeNull();
    expect(await handle(new Request(`${ORIGIN}/ashiatoish/state`))).toBeNull();
  });

  it("has no record, register, startBatch, endBatch or setActive route", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");

    for (const route of [
      "record",
      "register",
      "startBatch",
      "start-batch",
      "endBatch",
      "setActive",
      "export",
      "get",
      "",
    ]) {
      for (const method of ["GET", "POST"]) {
        const res = (await handle(
          browser(route, { method, body: { action: "cart.add", target: { id: "x", label: "x" }, after: 1 } }),
        ))!;

        expect(res.status, `${method} ${route}`).toBe(404);
      }
    }

    expect(ledger.batch).toBeNull();
    expect(ledger.current()).toEqual([]);
  });

  it("reads are GET only, person actions POST only", async () => {
    const { handle, ledgerOf } = site();
    ledgerOf("a");

    for (const route of READ_ROUTES) expect((await handle(browser(route, { method: "POST" })))!.status).toBe(405);

    for (const route of PERSON_ROUTES) expect((await handle(browser(route, { method: "GET" })))!.status).toBe(405);
  });
});

describe("state and stream", () => {
  it("GET state is current(), summary() and batch, redacted by default", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    await run(ledger);
    const res = (await handle(browser("state")))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const s = (await res.json()) as Snapshot;
    expect(s.batch).toEqual(ledger.batch);
    expect(s.summary).toEqual(ledger.summary());
    expect(s.records).toEqual(ledger.export());
    expect(s.records.every(noValues)).toBe(true);
    expect(typeof s.seq).toBe("number");
  });

  it("the stream opens with a snapshot, then carries change, batchstart, batchend, human and active in order", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const res = (await handle(browser("events")))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    const reading = readStream(res, (m) => m.event === "human");
    await new Promise((r) => setTimeout(r, 0));
    const { eggs } = await run(ledger);
    ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
    expect((await ledger.revert(eggs.id)).ok).toBe(true);
    const msgs = await reading;
    expect(msgs[0]!.event).toBe("state");
    expect((msgs[0]!.data as Snapshot).records).toEqual([]);
    expect(msgs.map((m) => m.event)).toEqual([
      "state",
      "batchstart",
      "change",
      "change",
      "batchend",
      "active",
      "change",
      "change",
      "human",
    ]); // reverting, reverted
    const seqs = msgs.slice(1).map((m) => Number(m.id));
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    const last = msgs.at(-1)!.data as StreamMessage;
    expect(last.state.summary).toEqual(ledger.summary());
    expect(last.state.seq).toBe(Number(msgs.at(-1)!.id));
    expect((msgs[5]!.data as StreamMessage).detail).toEqual({ id: "line-eggs", label: "Free-range eggs" });
  });

  it("by default the stream carries no before, after, refs or operator, in records, details or human records", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const reading = readStream((await handle(browser("events")))!, (m) => m.event === "human");
    await new Promise((r) => setTimeout(r, 0));
    ledger.startBatch("Reorder", { ...agent, operator: "op.example" });
    const eggs = await ledger.record(add("eggs", "Free-range eggs"));
    await ledger.record(add("milk", "Oat milk"));
    ledger.endBatch();
    await ledger.revertAll();
    const msgs = await reading;
    const records: ChangeRecord[] = [];

    for (const m of msgs) {
      const d = m.data as StreamMessage & Snapshot;
      records.push(...(m.event === "state" ? d.records : d.state.records));

      if (m.event === "change") records.push(d.detail as ChangeRecord);

      if (m.event === "human") records.push(...(d.detail as { records: ChangeRecord[] }).records);
    }

    expect(records.length).toBeGreaterThan(4);
    expect(records.every(noValues)).toBe(true);
    expect(JSON.stringify(msgs)).not.toContain("op.example");
    expect(JSON.stringify(msgs)).not.toContain("test-ref");
    expect(eggs.refs).toBeDefined();
  });

  it("a site's redact can let more out for the request it is answering", async () => {
    const { handle, ledgerOf } = site({
      redact: (r, req) => (req.headers.get("x-own-page") ? { ...redactValues(r), after: r.after } : redactValues(r)),
    });

    const ledger = ledgerOf("a");
    await run(ledger);
    const own = (await (await handle(browser("state", { headers: { "x-own-page": "1" } })))!.json()) as Snapshot;
    expect(own.records.find((r) => r.action === "order.place")!.after).toEqual({
      lines: [{ sku: "eggs", qty: 1 }],
      total: 4.2,
    });
    const other = (await (await handle(browser("state")))!.json()) as Snapshot;
    expect(other.records.every(noValues)).toBe(true);
  });
});

describe("person actions", () => {
  it("revert, revert-all, keep, decline, challenge and confirm each call the ledger and return its result", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    let { eggs, o } = await run(ledger, true);

    let r = await act(handle, "keep", { id: eggs.id });
    expect(r.status).toBe(200);
    expect(r.body.result).toEqual({ ok: true });
    expect(ledger.get(eggs.id)!.reviewed).toBe(true);
    expect(r.body.seq).toBeGreaterThan(0);

    r = await act(handle, "revert", { id: eggs.id });
    expect(r.body.result).toEqual({ ok: true });
    expect(ledger.get(eggs.id)!.status).toBe("reverted");

    r = await act(handle, "decline", { id: o.id });
    expect(r.body.result).toEqual({ ok: true });
    expect(ledger.get(o.id)!.status).toBe("declined");

    ({ eggs, o } = await run(ledger));
    r = await act(handle, "revert-all", {});
    expect(r.body.result).toEqual({ ok: true, reverted: 1 });

    ({ o } = await run(ledger));
    r = await act(handle, "challenge", { id: o.id });
    const c = r.body.result as { ok: true; challenge: { recordId: string; nonce: string } };
    expect(c.ok).toBe(true);
    expect(c.challenge.recordId).toBe(o.id);
    r = await act(handle, "confirm", { id: o.id, proof: PROOF });
    expect(r.body.result).toEqual({ ok: true });
    expect(ledger.get(o.id)!.status).toBe("confirmed");
  });

  it("the reply's seq is reached only after the action's events", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { eggs } = await run(ledger);
    const reading = readStream((await handle(browser("events")))!, (m) => m.event === "human");
    await new Promise((r) => setTimeout(r, 0));
    const r = await act(handle, "revert", { id: eggs.id });
    const msgs = await reading;
    expect(Number(msgs.at(-1)!.id)).toBe(r.body.seq);
  });

  it("refusals pass through unchanged", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { eggs, o } = await run(ledger);

    const direct = {
      revert: await ledger.revert("nope"),
      keep: ledger.keep(eggs.id),
      decline: ledger.decline(eggs.id),
      challenge: ledger.challenge("nope"),
      "revert-all": await ledger.revertAll({ batch: "nope" }),
    };

    for (const [route, want] of Object.entries(direct)) {
      const body =
        route === "revert-all" ? { batch: "nope" } : { id: route === "keep" || route === "decline" ? eggs.id : "nope" };

      const r = await act(handle, route, body);
      expect(r.status, route).toBe(200);
      expect(r.body.result, route).toEqual(want);
    }

    // A confirm without a challenge, then with a wrong proof: refused, still pending.
    let r = await act(handle, "confirm", { id: o.id, proof: PROOF });
    expect(r.body.result!.ok).toBe(false);
    await act(handle, "challenge", { id: o.id });
    r = await act(handle, "confirm", { id: o.id, proof: "made up by the agent" });
    expect(r.body.result!.ok).toBe(false);
    expect(ledger.get(o.id)!.status).toBe("pending");
  });

  it("refuses a malformed body without touching the ledger", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { eggs } = await run(ledger);

    for (const body of [
      "not json",
      "[]",
      "null",
      JSON.stringify({ id: 3 }),
      JSON.stringify({ id: "" }),
      JSON.stringify({}),
    ]) {
      const res = (await handle(browser("revert", { body })))!;
      expect(res.status, body).toBe(400);
    }

    expect((await handle(browser("revert-all", { body: JSON.stringify({ batch: 7 }) })))!.status).toBe(400);
    const big = JSON.stringify({ id: eggs.id, pad: "x".repeat(70_000) });
    expect((await handle(browser("revert", { body: big })))!.status).toBe(413);
    expect(ledger.get(eggs.id)!.status).toBe("applied");
  });
});

describe("who may read or act", () => {
  it("runs authorize on every route, reads included, and refuses when it says no", async () => {
    const { handle, ledgerOf, authorized, deny } = site();
    const ledger = ledgerOf("a");
    const { eggs, o } = await run(ledger);

    for (const route of ROUTES) await handle(browser(route, { body: { id: eggs.id } }));
    expect(authorized.map((a) => a.route)).toEqual(ROUTES);
    deny();

    for (const route of ROUTES) {
      const res = (await handle(
        browser(route, {
          body: {
            id: route === "decline" || route === "challenge" || route === "confirm" ? o.id : eggs.id,
            proof: PROOF,
          },
        }),
      ))!;

      expect(res.status, route).toBe(403);
    }
  });

  it("refuses a session the site doesn't know on every route", async () => {
    const { handle, ledgerOf } = site();
    await run(ledgerOf("a"));

    for (const route of ROUTES) {
      expect((await handle(browser(route, { sid: "stranger", body: { id: "x" } })))!.status, route).toBe(403);
      expect((await handle(browser(route, { headers: { cookie: null }, body: { id: "x" } })))!.status, route).toBe(403);
    }
  });

  it("refuses an agent or API credential on every route, even when authorize would allow it", async () => {
    const { handle, ledgerOf, authorized } = site();
    const ledger = ledgerOf("a");
    const { eggs, o } = await run(ledger);
    const n = authorized.length;

    for (const route of ROUTES) {
      for (const auth of ["Bearer mcp-oauth-token", "Basic dXNlcjpwYXNz", "DPoP x"]) {
        const res = (await handle(
          browser(route, { headers: { authorization: auth }, body: { id: route === "decline" ? o.id : eggs.id } }),
        ))!;

        expect(res.status, `${route} ${auth}`).toBe(403);
      }
    }

    expect(authorized.length).toBe(n);
    expect(ledger.get(eggs.id)!.status).toBe("applied");
    expect(ledger.get(o.id)!.status).toBe("pending");
  });

  it("refuses cross-origin, cross-site and header-less requests, and missing or wrong CSRF headers", async () => {
    const { handle, ledgerOf } = site();
    const ledger = ledgerOf("a");
    const { eggs } = await run(ledger);

    const bad: Record<string, string | null>[] = [
      { "x-ashiato": null },
      { "x-ashiato": "0" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      { "sec-fetch-site": "none" },
      { origin: "https://evil.test" },
      { origin: "null" },
      { "sec-fetch-site": null, origin: null },
    ];

    for (const route of ROUTES) {
      for (const headers of bad) {
        const res = (await handle(browser(route, { headers, body: { id: eggs.id } })))!;
        expect(res.status, `${route} ${JSON.stringify(headers)}`).toBe(403);
      }
    }

    for (const type of [null, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      const res = (await handle(browser("revert", { headers: { "content-type": type }, body: { id: eggs.id } })))!;
      expect(res.status, String(type)).toBe(415);
    }

    expect(ledger.get(eggs.id)!.status).toBe("applied");
    // A browser that sends Origin but no fetch metadata, from the right origin, is fine.
    const ok = await act(handle, "revert", { id: eggs.id }, { headers: { "sec-fetch-site": null } });
    expect(ok.body.result).toEqual({ ok: true });
  });

  it("accepts the origins the site lists, and only those", async () => {
    const { handle, ledgerOf } = site({ origins: ["https://www.shop.test"] });
    const { eggs } = await run(ledgerOf("a"));
    expect(
      (await handle(browser("revert", { headers: { "sec-fetch-site": null }, body: { id: eggs.id } })))!.status,
    ).toBe(403);

    const r = await act(
      handle,
      "revert",
      { id: eggs.id },
      { headers: { "sec-fetch-site": null, origin: "https://www.shop.test" } },
    );

    expect(r.body.result).toEqual({ ok: true });
  });

  it("sends no CORS headers on any response, preflight included", async () => {
    const { handle, ledgerOf } = site();
    const { eggs } = await run(ledgerOf("a"));
    const responses: Response[] = [];

    for (const route of ROUTES) {
      responses.push((await handle(browser(route, { body: { id: eggs.id } })))!);
      responses.push(
        (await handle(browser(route, { headers: { origin: "https://evil.test" }, body: { id: eggs.id } })))!,
      );
      responses.push(
        (await handle(
          new Request(`${ORIGIN}${PREFIX}/${route}`, {
            method: "OPTIONS",
            headers: {
              origin: "https://evil.test",
              "access-control-request-method": "POST",
              "access-control-request-headers": "x-ashiato, content-type",
            },
          }),
        ))!,
      );
    }

    for (const res of responses) {
      for (const [k] of res.headers) expect(k.toLowerCase().startsWith("access-control-"), k).toBe(false);
    }

    expect(responses.filter((_, i) => i % 3 === 2).every((r) => r.status === 405)).toBe(true);

    for (const r of responses) await r.body?.cancel();
  });

  it("two sessions get separate ledgers: neither reads nor acts on the other's", async () => {
    const { handle, ledgerOf } = site();
    const a = ledgerOf("a");
    const b = ledgerOf("b");
    const { eggs, o } = await run(a);
    const sb = (await (await handle(browser("state", { sid: "b" })))!.json()) as Snapshot;
    expect(sb.records).toEqual([]);
    expect(sb.batch).toBeNull();

    for (const [route, id] of [
      ["revert", eggs.id],
      ["keep", eggs.id],
      ["decline", o.id],
      ["challenge", o.id],
    ] as const) {
      const r = await act(handle, route, { id }, { sid: "b" });
      expect(r.body.result!.ok, route).toBe(false);
    }

    expect((await act(handle, "revert-all", {}, { sid: "b" })).body.result!.ok).toBe(false);
    expect(a.get(eggs.id)!.status).toBe("applied");
    expect(a.get(o.id)!.status).toBe("pending");
    expect(b.current()).toEqual([]);

    const reading = readStream((await handle(browser("events", { sid: "b" })))!, () => false, 1);
    const first = await reading;
    expect((first[0]!.data as Snapshot).records).toEqual([]);
  });

  it("a ledgerFor that finds none answers 404", async () => {
    const { handle, ledgers } = site({ authorize: () => true });
    expect(ledgers.size).toBe(0);

    for (const route of ROUTES) expect((await handle(browser(route, { body: { id: "x" } })))!.status, route).toBe(404);
  });
});

describe("robustness", () => {
  it("a subscriber whose send throws (a throwing redact) is dropped; the others and the ledger carry on", async () => {
    const thrown: unknown[] = [];
    const onUncaught = (e: unknown) => thrown.push(e);
    process.on("uncaughtException", onUncaught);

    try {
      const { handle, ledgerOf } = site({
        redact: (r, req) => {
          if (req.headers.get("x-bad") && r.status === "reverting") throw new Error("redact broke");

          return redactValues(r);
        },
      });

      const ledger = ledgerOf("a");
      const { eggs } = await run(ledger);

      const bad = readStream(
        (await handle(browser("events", { headers: { "x-bad": "1" } })))!,
        (m) => m.event === "human",
      );

      const good = readStream((await handle(browser("events")))!, (m) => m.event === "human");
      await new Promise((r) => setTimeout(r, 0));
      expect(await ledger.revert(eggs.id)).toEqual({ ok: true });
      expect((await good).at(-1)!.event).toBe("human");
      const badMsgs = await bad.catch(() => [] as { event: string }[]);
      expect(badMsgs.some((m) => m.event === "human")).toBe(false);
      await new Promise((r) => setTimeout(r, 10));
      expect(thrown).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  it("a stalled subscriber is closed once its queue passes the limit, not buffered without end", async () => {
    const { handle, ledgerOf } = site({ maxQueueBytes: 4096 });
    const ledger = ledgerOf("a");
    const res = (await handle(browser("events")))!;
    ledger.startBatch("Lots", agent);

    for (let i = 0; i < 40; i++) await ledger.record(add(`sku${i}`, `Item ${i}`));
    ledger.endBatch();
    // Now the reader wakes up: it gets at most what was queued, then the stream ends, well short of 40 records.
    const msgs = await readStream(res, () => false, 1000).catch(() => "errored" as const);

    if (msgs !== "errored") expect(msgs.filter((m) => m.event === "change").length).toBeLessThan(40);
    // It can reconnect and resync from a fresh snapshot.
    const again = await readStream((await handle(browser("events")))!, () => true);
    expect((again[0]!.data as Snapshot).records).toHaveLength(40);
  });

  it("limits a body by bytes, not UTF-16 units", async () => {
    const { handle, ledgerOf } = site();
    const { eggs } = await run(ledgerOf("a"));
    const body = JSON.stringify({ id: eggs.id, note: "é".repeat(40_000) }); // ~40k units, ~80k bytes
    expect(body.length).toBeLessThan(64 * 1024);
    expect((await handle(browser("revert", { body })))!.status).toBe(413);
  });

  it("limits a chunked body with no length, and stops reading it", async () => {
    const { handle, ledgerOf } = site();
    await run(ledgerOf("a"));
    let pulled = 0;
    let cancelled = false;

    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new TextEncoder().encode(" ".repeat(8192)));
      },
      cancel() {
        cancelled = true;
      },
    });

    const base = browser("revert", { body: {} });

    const req = new Request(base.url, {
      method: "POST",
      headers: base.headers,
      body: endless,
      duplex: "half",
    } as RequestInit);

    expect(req.headers.get("content-length")).toBeNull();
    expect((await handle(req))!.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(20);
  }, 5000);

  it("every snapshot names its hub's epoch: the same for one ledger, new for a new one", async () => {
    const { handle, ledgerOf, ledgers } = site();
    ledgerOf("a");
    const s1 = (await (await handle(browser("state")))!.json()) as Snapshot;
    const s2 = (await (await handle(browser("state")))!.json()) as Snapshot;
    expect(typeof s1.epoch).toBe("string");
    expect(s2.epoch).toBe(s1.epoch);
    ledgers.delete("a");
    ledgerOf("a"); // the site made a new ledger for the session (a restart, say)
    const s3 = (await (await handle(browser("state")))!.json()) as Snapshot;
    expect(s3.epoch).not.toBe(s1.epoch);
    const { eggs } = await run(ledgers.get("a")!);
    const r = await act(handle, "revert", { id: eggs.id });
    expect((r.body as { epoch?: string }).epoch).toBe(s3.epoch);
  });
});

describe("challenge content", () => {
  it("is the one place the default redaction lets after out: Challenge.content, to the person's own authorized page", async () => {
    const { handle, ledgerOf } = site();
    const { o } = await run(ledgerOf("a"));
    const state = (await (await handle(browser("state")))!.json()) as Snapshot;
    expect(state.records.every(noValues)).toBe(true);
    const r = await act(handle, "challenge", { id: o.id });
    const c = r.body.result as { ok: true; challenge: { content: string } };
    expect(JSON.parse(c.challenge.content)).toEqual({
      action: "order.place",
      target: { id: "order", label: "Order" },
      after: { lines: [{ sku: "eggs", qty: 1 }], total: 4.2 },
    });
  });
});
