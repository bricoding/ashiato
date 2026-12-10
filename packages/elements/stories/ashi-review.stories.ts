import type { Meta, StoryObj } from "@storybook/web-components-vite";
import { grocery, html, lastWeek } from "./ledger.js";
import type { Options, Story } from "./ledger.js";

/** `ashi-review`: the trail in the order the agent made it, with what needs the person pinned above. */
const meta: Meta = {
  title: "Elements/ashi-review",
  render: (_args, { loaded, parameters }) => {
    const { name } = loaded.story as Story;

    const extra = String(parameters.attrs ?? "");

    return parameters.harness
      ? html(`<ashi-review ledger="${name}" surface="harness" confirm-href="#gate" ${extra}></ashi-review>`)
      : html(`<ashi-review ledger="${name}" surface="site" confirm="gate" ${extra}></ashi-review>`);
  },
};

export default meta;

type S = StoryObj;

const from = (opts: Options) => [async () => ({ story: await grocery(opts) })];

/** A finished run with nothing flagged. */
export const Finished: S = { loaders: from({ pending: true }) };

/** A flagged substitution is pinned at the top, and stays in its place in the trail. */
export const HasFlagged: S = { loaders: from({ flagged: true, pending: true }), parameters: { state: "has-flagged" } };

/** The run is still going: "is working", and the trail ends with "Still working". */
export const Running: S = { loaders: from({ running: true }), parameters: { state: "running" } };

/** In an agent's chat (MCP App): no confirm or decline control, a link back to the site's gate. */
export const Harness: S = { loaders: from({ flagged: true, pending: true }), parameters: { harness: true } };

/**
 * Back a week later: the run is rehydrated from the site's store into a fresh Ledger (`import()`).
 * A change past its undo time shows as final, with no Undo. Undo all counts only what revertAll would undo before it stops at such a change; here the newest is past its time, so there is none.
 */
export const History: S = { loaders: [async () => ({ story: await lastWeek() })] };

/** The agent looked around between its changes: each run of lookups is one counted step. */
export const Trail: S = { loaders: from({ flagged: true, pending: true, looked: true }) };

/** Folded to a one-line bar: one button, with the counts in its fixed name. */
export const Folded: S = {
  loaders: from({ flagged: true, pending: true, looked: true }),
  parameters: { attrs: "collapsible folded" },
};

/** Open, with the same button in the header. */
export const Collapsible: S = {
  loaders: from({ flagged: true, pending: true, looked: true }),
  parameters: { attrs: "collapsible" },
};
