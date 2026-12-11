// On hold (SPEC.md D57, D61): `ashi-confirm` and `ashi-presence` are not part of the main entry any
// more. They still work and are kept; import this entry to define them. Details: docs/SPEC.md, Version 2.
import "./index.js";
import { TmConfirm } from "./confirm.js";
import { TmPresence } from "./presence.js";

export { TmConfirm, DEFAULT_CONFIRM_TEXT, serializeAssertion } from "./confirm.js";

export type { AssertionJSON } from "./confirm.js";

export { TmPresence, DEFAULT_PRESENCE_TEXT } from "./presence.js";

/** Defines `ashi-confirm` and `ashi-presence` (once). Runs on import. */
export function defineOnHold(registry: CustomElementRegistry = customElements): void {
  if (!registry.get("ashi-confirm")) registry.define("ashi-confirm", TmConfirm);

  if (!registry.get("ashi-presence")) registry.define("ashi-presence", TmPresence);
}

defineOnHold();
