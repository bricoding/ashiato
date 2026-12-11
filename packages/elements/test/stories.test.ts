// Every story labelled with a state really reaches it: each one is rendered through Storybook's
// portable stories (loaders, render, play) and its element must match `:state(<name>)`.
import { setProjectAnnotations } from "@storybook/web-components";
import * as renderer from "@storybook/web-components/entry-preview";
import { composeStories } from "storybook/preview-api";
import { afterEach, beforeAll, expect, it } from "vitest";
import { cdp } from "vitest/browser";
import preview from "../.storybook/preview.js";
import * as announcer from "../stories/ashi-announcer.stories.js";
import * as confirm from "../stories/ashi-confirm.stories.js";
import * as mark from "../stories/ashi-mark.stories.js";
import * as presence from "../stories/ashi-presence.stories.js";
import * as review from "../stories/ashi-review.stories.js";

// The renderer's own annotations (renderToCanvas), then the project's preview (decorators, globals).
const project = setProjectAnnotations([renderer as never, preview]);

beforeAll(project.beforeAll);

/** What the test uses of a composed story. */
type Composed = { parameters: Record<string, unknown>; run(context?: { canvasElement?: HTMLElement }): Promise<void> };

const compose = (mod: Record<string, unknown>) =>
  composeStories(mod as never, project) as unknown as Record<string, Composed>;

const files = {
  "ashi-mark": mark,
  "ashi-review": review,
  "ashi-confirm": confirm,
  "ashi-presence": presence,
  "ashi-announcer": announcer,
};

const canvases: HTMLElement[] = [];

afterEach(async () => {
  for (const c of canvases.splice(0)) c.remove();
  await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "" }] });
});

/** Renders one composed story into a fresh canvas, with loaders, decorators and play. */
async function render(story: { run(context?: { canvasElement?: HTMLElement }): Promise<void> }): Promise<HTMLElement> {
  const canvasElement = document.createElement("div");
  document.body.append(canvasElement);
  canvases.push(canvasElement);
  await story.run({ canvasElement });

  return canvasElement;
}

const labelled = Object.entries(files).flatMap(([tag, mod]) =>
  Object.entries(compose(mod)).flatMap(([name, story]) => {
    const state = (story.parameters as { state?: string }).state;

    return state ? [{ tag, name, state, story }] : [];
  }),
);

it("labels a story for every element state in the manifest", async () => {
  const manifest = (await import("../ashiato.manifest.json")).default as {
    elements: { tag: string; states: string[] }[];
  };

  const want = manifest.elements.flatMap((e) => e.states.map((s) => `${e.tag}:${s}`)).sort();
  expect(labelled.map((l) => `${l.tag}:${l.state}`).sort()).toEqual(want);
});

for (const { tag, name, state, story } of labelled) {
  it(`${tag} ${name} reaches :state(${state})`, async () => {
    const canvas = await render(story);
    await expect.poll(() => [...canvas.querySelectorAll(tag)].some((el) => el.matches(`:state(${state})`))).toBe(true);
  });
}

it("ashi-presence Active has no animation under a real prefers-reduced-motion", async () => {
  const Active = compose(presence).Active!;
  const canvas = await render(Active);
  const el = canvas.querySelector("ashi-presence")!;
  await expect.poll(() => el.matches(":state(active)")).toBe(true);
  const dot = el.shadowRoot!.querySelector<HTMLElement>(".dot")!;
  // The toolbar's motion global is "full" here, so only the media query can stop the pulse.
  expect(document.documentElement.hasAttribute("data-reduced-motion")).toBe(false);
  expect(getComputedStyle(dot).animationName).not.toBe("none");
  await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
  expect(getComputedStyle(dot).animationName).toBe("none");
});

it("ashi-review History renders an imported run: the change past its undo time is final, the undone one says so, one can still be undone", async () => {
  const canvas = await render(compose(review).History!);
  const el = canvas.querySelector("ashi-review")!;
  await expect.poll(() => el.shadowRoot!.querySelectorAll("li[data-id]").length).toBe(3);
  const root = el.shadowRoot!;

  const undo = [...root.querySelectorAll<HTMLButtonElement>('button[data-act="undo"]')].filter(
    (b) => !b.closest("[hidden]") && !b.hidden,
  );

  expect(undo.map((b) => b.getAttribute("aria-label"))).toEqual(["Undo: Added Free-range eggs"]);
  const rows = [...root.querySelectorAll<HTMLElement>("li[data-id]")].map((li) => li.textContent!);
  expect(rows.find((t) => t.includes("Sourdough"))).toContain("Can't be undone now");
  expect(rows.find((t) => t.includes("almond"))).toContain("Undone");
  // Its newest applied change is past its time, so revertAll would stop at once: no Undo all.
  expect(root.querySelector<HTMLElement>('[data-act="undo-all"]')?.checkVisibility() ?? false).toBe(false);
});
