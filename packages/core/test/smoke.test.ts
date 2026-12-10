import { expect, test } from "vitest";
import * as core from "../src/index.js";

test("exports a version", () => {
  expect(core.VERSION).toBe("0.0.0");
});
