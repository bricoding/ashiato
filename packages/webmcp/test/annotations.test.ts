// D53: the site's own tool annotations as risk defaults. Checked against MCP 2026-07-28
// `ToolAnnotations` and the WebMCP draft of 24 November 2026 (see README).
import { Ledger } from "@ashiato/core";
import type { Risk } from "@ashiato/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webmcp } from "../src/index.js";
import type { ToolAnnotations, WrapOptions } from "../src/index.js";

// These fixtures wrap reversible tools with no current or canRevert; keep the dev warning out of the log.
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

function setup() {
  const ledger = new Ledger({ verify: () => false });

  return { ledger, bridge: webmcp(ledger) };
}

const describeCall = () => ({ target: { id: "t", label: "T" }, before: { qty: 0 }, summary: "Did a thing" });
const revert = () => {};

function wrap(annotations: ToolAnnotations | undefined, opts: Partial<WrapOptions> = {}) {
  const { ledger, bridge } = setup();

  const tool = bridge.wrapTool(
    { name: "tool", description: "x", execute: () => "ok", ...(annotations ? { annotations } : {}) },
    { describe: describeCall, ...opts } as WrapOptions,
  );

  return { ledger, tool };
}

async function riskOf(annotations: ToolAnnotations | undefined, opts: Partial<WrapOptions> = {}): Promise<Risk> {
  const { ledger, tool } = wrap(annotations, opts);
  await tool.execute({});

  return ledger.current()[0]!.risk;
}

describe("risk from the site's annotations (no explicit risk)", () => {
  it("readOnlyHint: true is read", async () => {
    expect(await riskOf({ readOnlyHint: true })).toBe("read");
  });

  it("destructiveHint: false with a revert is reversible", async () => {
    expect(await riskOf({ destructiveHint: false }, { revert })).toBe("reversible");
    expect(await riskOf({ readOnlyHint: false, destructiveHint: false, idempotentHint: true }, { revert })).toBe(
      "reversible",
    );
  });

  it("destructiveHint: false without a revert is irreversible", async () => {
    expect(await riskOf({ destructiveHint: false })).toBe("irreversible");
  });

  it("anything else is irreversible", async () => {
    expect(await riskOf({ destructiveHint: true }, { revert })).toBe("irreversible");
    expect(await riskOf({ readOnlyHint: false }, { revert })).toBe("irreversible");
    expect(await riskOf({ consequentialHint: true }, { revert })).toBe("irreversible");
    // consequentialHint wins over an additive destructiveHint: false.
    expect(await riskOf({ destructiveHint: false, consequentialHint: true }, { revert })).toBe("irreversible");
  });

  it("a missing risk with no annotations still throws", () => {
    expect(() => wrap(undefined)).toThrow(/risk/);
    expect(() => wrap(undefined, { revert })).toThrow(/risk/);
  });

  it("annotations with no risk hint (readOnlyHint, destructiveHint, consequentialHint) still need a risk", () => {
    expect(() => wrap({})).toThrow(/risk/);
    expect(() => wrap({ untrustedContentHint: true, idempotentHint: true, openWorldHint: false })).toThrow(/risk/);
  });

  it("read-only annotations that also say destructive or consequential throw", () => {
    expect(() => wrap({ readOnlyHint: true, destructiveHint: true })).toThrow(/readOnlyHint/);
    expect(() => wrap({ readOnlyHint: true, consequentialHint: true })).toThrow(/readOnlyHint/);
  });
});

describe("an explicit risk", () => {
  it("wins over annotations that would raise or match it", async () => {
    expect(await riskOf({ readOnlyHint: true }, { risk: "irreversible" })).toBe("irreversible");
    expect(await riskOf({ destructiveHint: false }, { risk: "irreversible", revert })).toBe("irreversible");
    expect(await riskOf({ readOnlyHint: true }, { risk: "reversible", revert })).toBe("reversible");
    // MCP's destructive means "not only additive", not "can't be undone": the site's undo decides.
    expect(await riskOf({ destructiveHint: true }, { risk: "reversible", revert })).toBe("reversible");
    expect(await riskOf({ destructiveHint: true }, { risk: "irreversible" })).toBe("irreversible");
  });

  it("throws at wrapTool when it would lower the annotations' risk", () => {
    expect(() => wrap({ destructiveHint: true }, { risk: "read" })).toThrow(/lower/);
    expect(() => wrap({ consequentialHint: true }, { risk: "read" })).toThrow(/lower/);
    expect(() => wrap({ consequentialHint: true }, { risk: "reversible", revert })).toThrow(/lower/);
    // The site says the tool changes things, or describes how it changes them: not a read.
    expect(() => wrap({ readOnlyHint: false }, { risk: "read" })).toThrow(/lower/);
    expect(() => wrap({ destructiveHint: false }, { risk: "read" })).toThrow(/lower/);
  });

  it("a read never carries destructiveHint (MCP gives it meaning only for tools that change things)", () => {
    expect(() => wrap({ readOnlyHint: true, destructiveHint: false })).toThrow(/destructiveHint/);
    expect(() => wrap({ readOnlyHint: true, destructiveHint: false }, { risk: "read" })).toThrow(/destructiveHint/);
  });

  it("registers nothing when it throws, so the site can fix it and wrap again", () => {
    const { bridge } = setup();
    const def = { name: "place", description: "x", execute: () => "ok", annotations: { consequentialHint: true } };
    expect(() => bridge.wrapTool(def, { risk: "read", describe: describeCall })).toThrow(/lower/);
    expect(bridge.tools).toHaveLength(0);
    expect(() => bridge.wrapTool(def, { risk: "irreversible", describe: describeCall })).not.toThrow();
  });
});

describe("annotations the bridge offers", () => {
  it("irreversible tools carry destructiveHint: true as well as consequentialHint: true", () => {
    expect(wrap(undefined, { risk: "irreversible" }).tool.annotations).toMatchObject({
      consequentialHint: true,
      destructiveHint: true,
    });
    expect(wrap({ destructiveHint: true }).tool.annotations).toMatchObject({
      consequentialHint: true,
      destructiveHint: true,
    });
  });

  it("an irreversible tool never says read-only or additive, whatever the site wrote", () => {
    const a = wrap({ readOnlyHint: true, destructiveHint: false }, { risk: "irreversible" }).tool.annotations;
    expect(a).toMatchObject({ readOnlyHint: false, destructiveHint: true, consequentialHint: true });
  });

  it("a non-read tool never says read-only", () => {
    expect(wrap({ readOnlyHint: true }, { risk: "reversible", revert }).tool.annotations.readOnlyHint).toBe(false);
  });

  it("reads say readOnlyHint: true; reversible tools add no hint of their own", () => {
    expect(wrap(undefined, { risk: "read" }).tool.annotations).toEqual({ readOnlyHint: true });
    expect(wrap(undefined, { risk: "reversible", revert }).tool.annotations).toEqual({});
    expect(wrap({ destructiveHint: false, idempotentHint: true }, { revert }).tool.annotations).toEqual({
      destructiveHint: false,
      idempotentHint: true,
    });
  });

  it("the site's other hints pass through", () => {
    const a = wrap({ untrustedContentHint: true, openWorldHint: false, title: "Peek" }, { risk: "read" }).tool
      .annotations;

    expect(a).toEqual({ readOnlyHint: true, untrustedContentHint: true, openWorldHint: false, title: "Peek" });
  });
});
