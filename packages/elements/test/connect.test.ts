import { afterEach, expect, expectTypeOf, it } from "vitest";
import type { Ledger, ReviewSource } from "@ashiato/core";
import "../src/on-hold.js";
import { connect, subscribe } from "../src/index.js";
import type { Binding, LedgerSource, LedgerSourceEvent } from "../src/index.js";
import { add, agent, grocerLedger, mount, proxyOf } from "./helpers.js";

const cleanup: (() => void)[] = [];

afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const conn = (...args: Parameters<typeof connect>) => {
  const off = connect(...args);
  cleanup.push(off);

  return off;
};

function watch(host: Element, events: LedgerSourceEvent[] = ["change"]) {
  const calls: { binding: Binding | null; type?: string }[] = [];
  const off = subscribe(host, events, (binding, e) => calls.push({ binding, type: e?.type }));
  cleanup.push(off);

  return calls;
}

it("calls back at once with no binding before connect, then with the ledger once connected", () => {
  const host = mount(`<span></span>`).firstElementChild!;
  const calls = watch(host);
  expect(calls).toEqual([{ binding: null, type: undefined }]);
  const ledger = grocerLedger();
  conn(ledger);
  expect(calls.at(-1)!.binding!.ledger).toBe(ledger);
});

it("forwards the listed ledger events, and only those", async () => {
  const ledger = grocerLedger();
  conn(ledger);
  const calls = watch(mount(`<span></span>`).firstElementChild!, ["batchstart"]);
  ledger.startBatch("x", agent);
  ledger.setActive(null);
  expect(calls.map((c) => c.type)).toEqual([undefined, "batchstart"]);
});

it("picks a named ledger through the ledger attribute", () => {
  const main = grocerLedger();
  const admin = grocerLedger();
  conn(main);
  conn(admin, { name: "admin" });
  const [a, b] = mount(`<span></span><span ledger="admin"></span>`).children;
  expect(watch(a!).at(-1)!.binding!.ledger).toBe(main);
  expect(watch(b!).at(-1)!.binding!.ledger).toBe(admin);
});

it("rebinds when the ledger is swapped, and stops hearing the old one", () => {
  const first = grocerLedger();
  conn(first);
  const calls = watch(mount(`<span></span>`).firstElementChild!, ["batchstart"]);
  const second = grocerLedger();
  conn(second);
  expect(calls.at(-1)!.binding!.ledger).toBe(second);
  const n = calls.length;
  first.startBatch("old", agent);
  expect(calls).toHaveLength(n);
  second.startBatch("new", agent);
  expect(calls).toHaveLength(n + 1);
});

it("disconnect unbinds elements", () => {
  const ledger = grocerLedger();
  const off = conn(ledger);
  const calls = watch(mount(`<span></span>`).firstElementChild!, ["batchstart"]);
  off();
  expect(calls.at(-1)!.binding).toBeNull();
  const n = calls.length;
  ledger.startBatch("x", agent);
  expect(calls).toHaveLength(n);
});

it("a stale disconnect does not unbind a newer ledger", () => {
  const offFirst = conn(grocerLedger());
  const second = grocerLedger();
  conn(second);
  const calls = watch(mount(`<span></span>`).firstElementChild!);
  offFirst();
  expect(calls.at(-1)!.binding!.ledger).toBe(second);
});

it("unsubscribe stops all callbacks", () => {
  const ledger = grocerLedger();
  conn(ledger);
  const calls: unknown[] = [];
  const off = subscribe(mount(`<span></span>`).firstElementChild!, ["batchstart"], () => calls.push(1));
  off();
  ledger.startBatch("x", agent);
  conn(grocerLedger());
  expect(calls).toHaveLength(1);
});

it("remembers the active target, for elements that connect later", () => {
  const ledger = grocerLedger();
  conn(ledger);
  ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
  const calls = watch(mount(`<span></span>`).firstElementChild!);
  expect(calls.at(-1)!.binding!.active).toEqual({ id: "line-eggs", label: "Free-range eggs" });
  ledger.setActive(null);
  expect(calls.at(-1)!.binding!.active).toBeNull();
});

it("a Ledger is a LedgerSource, and a LedgerSource is a ReviewSource (type checks)", () => {
  expectTypeOf<Ledger>().toExtend<LedgerSource>();
  expectTypeOf<LedgerSource>().toExtend<ReviewSource>();
  expectTypeOf<LedgerSourceEvent>().toEqualTypeOf<"change" | "batchstart" | "batchend" | "human" | "active">();
  expectTypeOf<Binding["source"]>().toEqualTypeOf<LedgerSource>();
  expectTypeOf<Binding["ledger"]>().toEqualTypeOf<Ledger | null>();
});

it("binds a Ledger as both source and ledger", () => {
  const ledger = grocerLedger();
  conn(ledger);
  const b = watch(mount(`<span></span>`).firstElementChild!).at(-1)!.binding!;
  expect(b.source).toBe(ledger);
  expect(b.ledger).toBe(ledger);
});

it("binds any LedgerSource: ledger is null, events and the active target come from the source", () => {
  const ledger = grocerLedger();
  const source = proxyOf(ledger);
  conn(source);
  const calls = watch(mount(`<span></span>`).firstElementChild!, ["batchstart", "human"]);
  const b = calls.at(-1)!.binding!;
  expect(b.source).toBe(source);
  expect(b.ledger).toBeNull();
  ledger.startBatch("x", agent);
  ledger.setActive({ id: "line-eggs", label: "Free-range eggs" });
  expect(calls.at(-1)!.type).toBe("batchstart");
  expect(b.active).toEqual({ id: "line-eggs", label: "Free-range eggs" });
});

it("elements render from a LedgerSource that is not a Ledger", async () => {
  const ledger = grocerLedger();
  conn(proxyOf(ledger));

  const host = mount(
    `<ashi-mark target="line-eggs"><span>Eggs</span></ashi-mark><ashi-review></ashi-review><ashi-presence></ashi-presence>`,
  );

  ledger.startBatch("Reorder", agent);
  await ledger.record(add("eggs", "Free-range eggs"));
  ledger.endBatch();
  expect(host.querySelector("ashi-mark")!.matches(":state(agent-applied)")).toBe(true);
  expect(host.querySelector("ashi-review")!.shadowRoot!.textContent).toContain("Added Free-range eggs");
  expect(host.querySelector("ashi-presence")!.shadowRoot!.textContent).toMatch(/finished/);
});
