import type { Meta, StoryObj } from "@storybook/web-components-vite";
import "../src/on-hold.js";
import { grocery, html } from "./ledger.js";
import type { Options, Story } from "./ledger.js";

/** `ashi-presence`: one line of text, visual only (never a live region). */
const meta: Meta = {
  title: "On hold/ashi-presence",
  render: (_args, { loaded }) =>
    html(`<ashi-presence ledger="${(loaded.story as Story).name}" scope="your cart"></ashi-presence>`),
};

export default meta;

type S = StoryObj;

const from = (opts: Options) => [async () => ({ story: await grocery(opts) })];

/** A run is going, on the eggs line. The pulse stops under reduced motion. */
export const Active: S = { loaders: from({ running: true, active: "eggs" }), parameters: { state: "active" } };

/** The run ended. */
export const Finished: S = { loaders: from({ flagged: true }) };
