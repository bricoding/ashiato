import { AshiAnnouncer } from "./announcer.js";
import { AshiMark } from "./mark.js";
import { AshiReview } from "./review.js";
import { adoptStyles } from "./styles.js";

export { connect, subscribe } from "./connect.js";

export type {
  Binding,
  ConnectOptions,
  ConnectText,
  HumanDetail,
  HumanKind,
  LedgerSource,
  LedgerSourceEvent,
  ReviewRefusedDetail,
} from "./connect.js";

export type { ReviewSource, ReviewSourceEvent } from "@ashiato/core";

export { AshiMark } from "./mark.js";

export { AshiAnnouncer } from "./announcer.js";

export { AshiReview } from "./review.js";

/** Defines the elements (once) and adopts their default styles. Runs on import. */
export function define(registry: CustomElementRegistry = customElements): void {
  if (!registry.get("ashi-mark")) registry.define("ashi-mark", AshiMark);

  if (!registry.get("ashi-announcer")) registry.define("ashi-announcer", AshiAnnouncer);

  if (!registry.get("ashi-review")) registry.define("ashi-review", AshiReview);

  adoptStyles();
}

define();
