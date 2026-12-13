import { describe, expect, it } from "vitest";
import { effectiveRisk, isRisk, maxRisk } from "../src/policy.js";

describe("effectiveRisk", () => {
  it("read stays read", () => {
    expect(effectiveRisk({ risk: "read" })).toBe("read");
  });
  it("reversible with before stays reversible", () => {
    for (const before of [{ qty: 1 }, {}, 0]) expect(effectiveRisk({ risk: "reversible", before })).toBe("reversible");
  });
  it("reversible without before becomes irreversible", () => {
    expect(effectiveRisk({ risk: "reversible" })).toBe("irreversible");
    expect(effectiveRisk({ risk: "reversible", before: undefined })).toBe("irreversible");
    expect(effectiveRisk({ risk: "reversible", before: null })).toBe("irreversible");
  });
  it("irreversible stays irreversible even with a before", () => {
    expect(effectiveRisk({ risk: "irreversible", before: { qty: 1 } })).toBe("irreversible");
  });
});

describe("risk helpers", () => {
  it("maxRisk picks the higher risk and ignores undefined", () => {
    expect(maxRisk("read", "reversible")).toBe("reversible");
    expect(maxRisk("irreversible", "read", undefined)).toBe("irreversible");
    expect(maxRisk("reversible", undefined)).toBe("reversible");
  });
  it("isRisk accepts only the three risks", () => {
    expect(isRisk("reversible")).toBe(true);
    expect(isRisk("Reversible")).toBe(false);
    expect(isRisk("safe")).toBe(false);
  });
});
