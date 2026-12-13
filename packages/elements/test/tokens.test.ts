import { afterEach, expect, it } from "vitest";
import { cdp } from "vitest/browser";
import "../dist-tokens/ashiato.css";
import { grocerLedger } from "./helpers.js";
import { connect } from "../src/index.js";

const root = document.documentElement;
const token = (name: string) => getComputedStyle(root).getPropertyValue(`--ashi-${name}`).trim();

const prefers = (value: "dark" | "light") =>
  cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });

afterEach(async () => {
  await prefers("light");
  root.removeAttribute("data-theme");
  document.body.replaceChildren();
});

it('data-theme="dark" on the root switches the colour tokens, and leaves shape and type alone', () => {
  root.dataset.theme = "dark";
  expect(token("surface")).toBe("#12191a");
  expect(token("text")).toBe("#eee9de");
  // The inks and the panels are the same on a dark store: only the page tokens change.
  expect(token("agent-ink")).toBe("#339c63");
  expect(token("panel-surface")).toBe("#0e1314");
  expect(token("radius")).toBe("6px");
});

it("a panel is dark ink green on a light store and on a dark one", () => {
  const off = connect(grocerLedger());
  document.body.innerHTML = "<ashi-review></ashi-review>";
  const panel = document.querySelector("ashi-review")!.shadowRoot!.querySelector(".panel")!;

  for (const theme of ["light", "dark"]) {
    root.dataset.theme = theme;
    expect(getComputedStyle(panel).backgroundColor, theme).toBe("rgb(14, 19, 20)");
  }

  off();
});

it('data-theme="light" keeps the light tokens even when the OS prefers dark', async () => {
  await prefers("dark");
  expect(token("surface")).toBe("#12191a");
  root.dataset.theme = "light";
  expect(token("surface")).toBe("#ffffff");
});

it("with no data-theme and no colour-scheme emulation, the tokens are the light ones", () => {
  expect(root.hasAttribute("data-theme")).toBe(false);
  expect(token("surface")).toBe("#ffffff");
});
