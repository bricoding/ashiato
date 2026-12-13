// The page side: a `LedgerSource` for a ledger the site's server holds. Bind it with
// `connect(remoteLedger("/ashiato"), options)` and every Ashiato element reads and acts on it.
import type { Batch, ChangeRecord, HumanDetail, Ledger, Result, RevertAllResult, Summary } from "@ashiato/core";
import type { LedgerSource } from "@ashiato/elements";
import { HEADER } from "./wire.js";
import type { ActionReply, PersonRoute, Snapshot, StreamEvent, StreamMessage } from "./wire.js";

export interface RemoteLedgerOptions {
  /** The fetch to use. Default: the global `fetch`. Requests go with `credentials: "same-origin"`. */
  fetch?: typeof fetch;
  /** First wait before reconnecting a dropped stream; it doubles while connecting keeps failing. Default 1000 ms. */
  retryMs?: number;
  /** Longest wait between reconnects. Default 30 s. */
  maxRetryMs?: number;
  /** How long an action waits for its own events on the stream before reading `/state` instead. Default 5000 ms. */
  waitMs?: number;
  /** How long an action waits for the site's answer before it is `ok: false`. Default 15 s. */
  actionTimeoutMs?: number;
}

const EMPTY: Summary = {
  applied: 0,
  reverted: 0,
  flagged: 0,
  reads: 0,
  pending: 0,
  confirmed: 0,
  declined: 0,
  failed: 0,
  expired: 0,
  total: 0,
  final: false,
};

const copy = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A proxy for the server's ledger (see `remote()` on the server). It mirrors `batch`,
 * `current()`, `summary()` and `get()` from the server's event stream, re-dispatches its
 * `change`, `batchstart`, `batchend`, `human` and `active` events, and sends the person's actions
 * to the server, returning the server's own `Result`. An action resolves once this page has
 * dispatched the events it caused, as a local `Ledger`'s do. Records are as the server redacts
 * them for this page (by default, no `before`, `after` or `refs`).
 */
export class RemoteLedger extends EventTarget implements LedgerSource {
  /**
   * Resolves once the first state has arrived. Rejects if the site refuses the stream (401 or 403:
   * no session, or not this person's); the stream then stops for good, since retrying won't help.
   */
  readonly ready: Promise<void>;
  readonly #url: string;
  readonly #fetch: typeof fetch;
  readonly #retryMs: number;
  readonly #maxRetryMs: number;
  readonly #waitMs: number;
  readonly #actionTimeoutMs: number;
  /** The server hub's epoch the mirror follows; `seq` only orders within one. */
  #epoch: string | null = null;
  #fail!: (e: Error) => void;
  readonly #stop = new AbortController();
  #batch: Batch | null = null;
  #records: ChangeRecord[] = [];
  #summary: Summary = EMPTY;
  /** Every record seen, latest version, so `get()` finds records that left `current()`. */
  #seen = new Map<string, ChangeRecord>();
  #seq = -1;
  #waiters = new Set<{ seq: number; done(): void }>();
  #ready!: () => void;

  constructor(url: string, opts: RemoteLedgerOptions = {}) {
    super();
    this.#url = url.replace(/\/+$/, "");
    this.#fetch = opts.fetch ?? ((...a) => fetch(...a));
    this.#retryMs = opts.retryMs ?? 1000;
    this.#maxRetryMs = opts.maxRetryMs ?? 30_000;
    this.#waitMs = opts.waitMs ?? 5000;
    this.#actionTimeoutMs = opts.actionTimeoutMs ?? 15_000;
    this.ready = new Promise((ok, no) => {
      this.#ready = ok;
      this.#fail = no;
    });
    this.ready.catch(() => {}); // a page that never awaits ready gets no unhandled rejection
    void this.#listen();
  }

  get batch(): Batch | null {
    return copy(this.#batch);
  }
  current(): ChangeRecord[] {
    return copy(this.#records);
  }
  summary(): Summary {
    return copy(this.#summary);
  }
  get(id: string): ChangeRecord | undefined {
    return copy(this.#seen.get(id));
  }

  revert(id: string): Promise<Result> {
    return this.#act("revert", { id });
  }
  revertAll(opts?: { batch?: string }): Promise<RevertAllResult> {
    return this.#act("revert-all", opts?.batch === undefined ? {} : { batch: opts.batch }, { reverted: 0 });
  }
  keep(id: string): Promise<Result> {
    return this.#act("keep", { id });
  }
  decline(id: string): Promise<Result> {
    return this.#act("decline", { id });
  }
  challenge(id: string): Promise<ReturnType<Ledger["challenge"]>> {
    return this.#act("challenge", { id });
  }
  /** The proof goes to the server, whose own `verify` decides. Nothing here can confirm. */
  confirm(id: string, proof: unknown): Promise<Result> {
    return this.#act("confirm", { id, proof });
  }

  /** Stops the stream. Actions still work; the mirror no longer updates. */
  close(): void {
    this.#stop.abort();

    for (const w of this.#waiters) w.done();
    this.#waiters.clear();
  }

  /* ---------- Actions ---------- */

  async #act<R extends Result>(route: PersonRoute, body: unknown, extra: object = {}): Promise<R> {
    const no = (reason: string) => ({ ok: false, reason, ...extra }) as unknown as R;
    const late = "The site didn't answer in time. It may still have done it: check before trying again.";
    const timedOut = (e: unknown) => (e as { name?: string } | null)?.name === "TimeoutError";
    const signal = AbortSignal.timeout(this.#actionTimeoutMs);
    let res: Response;

    try {
      res = await this.#fetch(`${this.#url}/${route}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", [HEADER]: "1" },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      return no(timedOut(e) || signal.aborted ? late : `Couldn't reach the site: ${reasonOf(e)}. Nothing was changed.`);
    }

    let data: Partial<ActionReply<R>> & { error?: string };

    try {
      data = await res.json();
    } catch (e) {
      if (timedOut(e) || signal.aborted) return no(late);
      data = {};
    }

    if (!res.ok || !data.result)
      return no(`The site refused this${data.error ? `: ${data.error}` : ` (${res.status})`}. Nothing was changed.`);

    if (typeof data.seq === "number") await this.#caughtUp(data.epoch, data.seq);

    return data.result;
  }

  /** Waits until this page has dispatched the server's events up to `seq` of `epoch`; else reads `/state`. */
  async #caughtUp(epoch: string | undefined, seq: number): Promise<void> {
    if (this.#stop.signal.aborted) return;

    if (epoch !== undefined && epoch !== this.#epoch) return this.#resync(); // the server's hub is new: numbers don't compare

    if (this.#seq >= seq) return;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const reached = await new Promise<boolean>((resolve) => {
      const w = {
        seq,
        done: () => {
          this.#waiters.delete(w);
          clearTimeout(timer);
          resolve(true);
        },
      };

      this.#waiters.add(w);
      timer = setTimeout(() => {
        this.#waiters.delete(w);
        resolve(false);
      }, this.#waitMs);
    });

    if (reached || this.#stop.signal.aborted) return;

    return this.#resync();
  }

  async #resync(): Promise<void> {
    try {
      const res = await this.#fetch(`${this.#url}/state`, {
        credentials: "same-origin",
        headers: { [HEADER]: "1" },
        signal: AbortSignal.timeout(this.#actionTimeoutMs),
      });

      if (res.ok) this.#snapshot((await res.json()) as Snapshot);
    } catch {
      /* the stream will catch up when it reconnects */
    }
  }

  /* ---------- The stream ---------- */

  async #listen(): Promise<void> {
    const signal = this.#stop.signal;
    let failures = 0;

    while (!signal.aborted) {
      try {
        const res = await this.#fetch(`${this.#url}/events`, {
          credentials: "same-origin",
          headers: { accept: "text/event-stream", [HEADER]: "1" },
          signal,
        });

        if (res.status === 401 || res.status === 403) {
          await res.body?.cancel();
          // No session, or not this person's: retrying won't change that. Actions still answer for themselves.
          this.#fail(new Error(`The site refused this page's stream (${res.status}).`));

          return;
        }

        if (res.ok && res.body) {
          failures = 0;
          await this.#read(res.body);
        } else {
          failures++;
          await res.body?.cancel();
        }
      } catch {
        failures++; /* dropped or unreachable: retry below */
      }

      if (signal.aborted) break;
      const wait = Math.min(this.#maxRetryMs, this.#retryMs * 2 ** Math.max(0, failures - 1));
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  async #read(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();

    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };

    this.#stop.signal.addEventListener("abort", onAbort);
    let buf = "";

    try {
      for (;;) {
        const { value, done } = await reader.read();

        if (done || this.#stop.signal.aborted) return;
        buf += decoder.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
        let i: number;

        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          this.#message(block);

          if (this.#stop.signal.aborted) return;
        }
      }
    } finally {
      this.#stop.signal.removeEventListener("abort", onAbort);
    }
  }

  #message(block: string): void {
    let event = "message";
    const data: string[] = [];

    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const at = line.indexOf(":");
      const field = at < 0 ? line : line.slice(0, at);
      const value = at < 0 ? "" : line.slice(at + 1).replace(/^ /, "");

      if (field === "event") event = value;
      else if (field === "data") data.push(value);
    }

    if (!data.length) return;
    let parsed: unknown;

    try {
      parsed = JSON.parse(data.join("\n"));
    } catch {
      return;
    }

    if (event === "state") this.#snapshot(parsed as Snapshot);
    else this.#event(event as StreamEvent, parsed as StreamMessage);
  }

  /** A fresh snapshot (stream open or reconnect, or `/state`): dispatches `change` for each record that differs. */
  #snapshot(s: Snapshot): void {
    const newEpoch = s.epoch !== this.#epoch;

    if (!newEpoch && s.seq < this.#seq) return;
    const before = this.#seen;
    const prevBatch = this.#batch;
    this.#apply(s);

    if (newEpoch) {
      // Waiters counted in the old epoch's numbers: they are as caught up as they'll get.
      for (const w of [...this.#waiters]) w.done();
    }

    // A run that ended (or was replaced) while the stream was down still gets its one batchend,
    // so the announcer's one summary isn't lost.
    if (prevBatch?.running && (!s.batch || s.batch.id !== prevBatch.id || !s.batch.running)) {
      const ended = s.batch && s.batch.id === prevBatch.id ? s.batch : { ...prevBatch, running: false };
      this.dispatchEvent(new CustomEvent("batchend", { detail: copy(ended) }));
    }

    if (s.batch && s.batch.running && s.batch.id !== prevBatch?.id)
      this.dispatchEvent(new CustomEvent("batchstart", { detail: copy(s.batch) }));

    for (const r of s.records) {
      const old = before.get(r.id);

      if (!old || JSON.stringify(old) !== JSON.stringify(r))
        this.dispatchEvent(new CustomEvent("change", { detail: copy(r) }));
    }

    this.#ready();
    this.#release();
  }

  #event(type: StreamEvent, m: StreamMessage): void {
    if (m.state.epoch === this.#epoch && m.state.seq <= this.#seq) return; // already in a snapshot
    this.#apply(m.state);

    if (type === "change") this.#remember(m.detail as ChangeRecord);

    if (type === "human") {
      const d = m.detail as HumanDetail;

      if (d.kind === "revert-all") {
        d.records.forEach((r) => this.#remember(r));

        if (d.failed) this.#remember(d.failed.record);
      } else this.#remember(d.record);
    }

    this.dispatchEvent(new CustomEvent(type, { detail: copy(m.detail) }));
    this.#release();
  }

  #apply(s: Snapshot): void {
    this.#epoch = s.epoch;
    this.#seq = s.seq;
    this.#batch = s.batch;
    this.#records = s.records;
    this.#summary = s.summary;
    const seen = new Map(this.#seen);

    for (const r of s.records) seen.set(r.id, r);
    this.#seen = seen;
  }

  #remember(r: ChangeRecord): void {
    // The snapshot holds the latest version of records in view; keep the detail only for records outside it.
    if (!this.#records.some((x) => x.id === r.id)) this.#seen.set(r.id, r);
  }

  #release(): void {
    for (const w of [...this.#waiters]) if (this.#seq >= w.seq) w.done();
  }
}

/** A `LedgerSource` for the ledger the site's server holds at `url` (the `remote()` handler's prefix). */
export function remoteLedger(url: string, opts?: RemoteLedgerOptions): RemoteLedger {
  return new RemoteLedger(url, opts);
}
