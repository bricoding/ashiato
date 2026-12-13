import { RISKS as ORDER } from "./constants.js";
import type { Risk } from "./types.js";

export function isRisk(value: unknown): value is Risk {
  return ORDER.includes(value as Risk);
}

/** The higher of the given risks. */
export function maxRisk(...risks: (Risk | undefined)[]): Risk {
  return risks.reduce<Risk>((a, b) => (b && ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a), "read");
}

/** No `before` means the action cannot be undone, so it is held like an irreversible one. */
export function effectiveRisk(input: { risk: Risk; before?: unknown }): Risk {
  if (input.risk === "reversible" && (input.before === undefined || input.before === null)) {
    return "irreversible";
  }

  return input.risk;
}
