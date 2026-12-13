import type { Meta, StoryObj } from "@storybook/web-components-vite";
import { grocery, html } from "./ledger.js";
import type { Story } from "./ledger.js";

/**
 * `ashi-announcer`: the page's only live region. It has no custom states. Here the person's undo
 * (a real `ledger.revert`) makes it say one line; the log below shows each `ashi-announce` event.
 */
const meta: Meta = {
  title: "Elements/ashi-announcer",
  loaders: [async () => ({ story: await grocery({}) })],
  render: (_args, { loaded }) => {
    const { ledger, name, records } = loaded.story as Story;

    const root = html(`<p><button type="button">Undo: ${records.eggs!.summary}</button></p>
      <ashi-announcer ledger="${name}" min-gap-ms="0"></ashi-announcer>
      <p>Heard:</p><ol></ol>`);

    const log = root.querySelector("ol")!;
    root.addEventListener("ashi-announce", (e) => {
      const li = document.createElement("li");
      li.textContent = (e as CustomEvent<string>).detail;
      log.append(li);
    });
    root.querySelector("button")!.addEventListener("click", () => void ledger.revert(records.eggs!.id), { once: true });

    return root;
  },
};

export default meta;

export const Default: StoryObj = {};
