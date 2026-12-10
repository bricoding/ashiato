// The fixture shop's summary wording, shared by the page (sr.ts) and the specs' `summaryFor`.
import type { ChangeRecord } from "@ashiato/core";

export const summaryText = (applied: number, pending: number) =>
  `Test agent made ${applied} changes to your cart.${pending ? " Checkout is waiting for you." : ""}`;

/** What the fixture's summary must say for these records. */
export const summaryFor = (records: ChangeRecord[]) =>
  summaryText(
    records.filter((r) => r.status === "applied").length,
    records.filter((r) => r.status === "pending").length,
  );
