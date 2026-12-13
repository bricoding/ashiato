import { expect, it } from "vitest";
import { newLedger } from "./helpers.js";

it("stepTimeoutMs must be a positive number", () => {
  expect(() => newLedger({ stepTimeoutMs: 0 })).toThrow("stepTimeoutMs");
  expect(() => newLedger({ stepTimeoutMs: Number.NaN })).toThrow("stepTimeoutMs");
});
