import { TmAnnouncer } from "./announcer.js";
import { TmMark } from "./mark.js";
import { TmReview } from "./review.js";
import { adoptStyles } from "./styles.js";

export { connect, subscribe } from "./connect.js";

export type {
  Binding,
  ChallengeResult,
  ConfirmOptions,
  ConnectOptions,
  HumanDetail,
  HumanKind,
  LedgerSource,
  LedgerSourceEvent,
  PasskeyRequestOptions,
  PresenceText,
  RefusedKind,
  ReviewRefusedDetail,
  ReviewText,
} from "./connect.js";

export type { ReviewSource, ReviewSourceEvent } from "@ashiato/core";

export { setState } from "./states.js";

export { CSS } from "./styles.js";

export { TmMark, MARK_STATES } from "./mark.js";

export { TmAnnouncer, defaultBatchText, defaultHumanText, defaultRefusedText } from "./announcer.js";

export { TmReview, DEFAULT_REVIEW_TEXT } from "./review.js";

/** Defines the elements (once) and adopts their default styles. Runs on import. */
export function define(registry: CustomElementRegistry = customElements): void {
  if (!registry.get("ashi-mark")) registry.define("ashi-mark", TmMark);

  if (!registry.get("ashi-announcer")) registry.define("ashi-announcer", TmAnnouncer);

  if (!registry.get("ashi-review")) registry.define("ashi-review", TmReview);

  adoptStyles();
}

define();
