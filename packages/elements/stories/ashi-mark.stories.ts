import type { Meta, StoryObj } from "@storybook/web-components-vite";
import { grocery, html } from "./ledger.js";
import type { Options, Story } from "./ledger.js";

/** `ashi-mark` in light DOM around the site's cart lines. Its states come from the records on its target. */
const meta: Meta = {
  title: "Elements/ashi-mark",
  render: (_args, { loaded }) => {
    const { name } = loaded.story as Story;

    return html(`<ul>
      <li><ashi-mark ledger="${name}" target="line-eggs"><span>Free-range eggs · 2 dozen</span></ashi-mark></li>
      <li><ashi-mark ledger="${name}" target="line-almond-milk"><span>Almond milk · 2 cartons</span></ashi-mark></li>
      <li><ashi-mark ledger="${name}" target="line-bread"><span>Sourdough loaf · 1 loaf (not changed)</span></ashi-mark></li>
    </ul>`);
  },
};

export default meta;

type S = StoryObj;

const from = (opts: Options) => [async () => ({ story: await grocery(opts) })];

/** A reversible change the agent applied: stripe and "Added by agent". */
export const Applied: S = { loaders: from({}), parameters: { state: "agent-applied" } };

/** A judgment call the site flagged: louder stripe and " · check this". */
export const Flagged: S = { loaders: from({ flagged: true }), parameters: { state: "agent-flagged" } };

/** The agent is working on this line right now (run still going). */
export const Active: S = {
  loaders: from({ flagged: true, running: true, active: "eggs" }),
  parameters: { state: "agent-active" },
};

/** The person kept the flagged change: " · you kept this". */
export const Reviewed: S = { loaders: from({ flagged: true, keep: true }), parameters: { state: "reviewed" } };
