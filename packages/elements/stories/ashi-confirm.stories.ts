import type { Meta, StoryObj } from "@storybook/web-components-vite";
import "../src/on-hold.js";
import { grocery, html } from "./ledger.js";
import type { Story } from "./ledger.js";

/**
 * `ashi-confirm`: the gate for an irreversible record. Storybook has no passkey server, so the verify
 * step never confirms here; the ledger's `verify` refuses every proof.
 */
const meta: Meta = {
  title: "On hold/ashi-confirm",
  loaders: [async () => ({ story: await grocery({ pending: true }) })],
  render: (_args, { loaded }) =>
    html(`<ashi-confirm id="gate" ledger="${(loaded.story as Story).name}"></ashi-confirm>`),
};

export default meta;

type S = StoryObj;

/** An order held for the person. Focus is never on the action by default. */
export const Pending: S = { parameters: { state: "pending" } };

/** The person opened the verify step (the play function presses the action button, as a person would). */
export const Verifying: S = {
  parameters: { state: "verifying" },
  play: async ({ canvasElement }) => {
    const gate = canvasElement.querySelector("ashi-confirm")!;
    await customElements.whenDefined("ashi-confirm");
    await new Promise((r) => requestAnimationFrame(r));
    const button = [...gate.shadowRoot!.querySelectorAll("button")].find((b) => b.textContent?.includes("Place order"));
    button?.click();
  },
};
