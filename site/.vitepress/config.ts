import { defineConfig } from "vitepress";

// Served from https://bricoding.github.io/ashiato/ (GitHub Pages, see .github/workflows/pages.yml).
export default defineConfig({
  base: "/ashiato/",
  title: "Ashiato",
  description:
    "Show what an AI agent changed on your site, let people undo it, and keep irreversible actions behind a step only they can complete.",
  lang: "en",
  cleanUrls: true,
  // Spec text names the elements as tags; they are custom elements, not Vue components.
  vue: { template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("ashi-") } } },
  srcExclude: ["test/**", "scripts/**"],
  // Links in the copied docs that point into the repo (source files, plans) have no page on the site.
  // The examples page links to the examples' local dev servers.
  ignoreDeadLinks: [/^\.\.?\/(?!spec|api|protocol|contract)/, /^https?:\/\/localhost[:/]/],
  themeConfig: {
    nav: [
      { text: "Getting started", link: "/getting-started" },
      // The demo and the Storybook are static files, not VitePress pages: _self stops the router taking the click.
      { text: "Demo", link: "/demo/", target: "_self" },
      { text: "Examples", link: "/examples" },
      { text: "API", link: "/reference/api" },
      { text: "Storybook", link: "/storybook/", target: "_self" },
      { text: "GitHub", link: "https://github.com/bricoding/ashiato" },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/getting-started" },
          { text: "Examples and Storybook", link: "/examples" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Spec", link: "/reference/spec" },
          { text: "Core API", link: "/reference/api" },
          { text: "Theming contract", link: "/reference/contract" },
        ],
      },
      {
        text: "More",
        items: [
          { text: "Without a page (on hold)", link: "/without-a-page" },
          { text: "Protocol (internal)", link: "/reference/protocol" },
        ],
      },
    ],
    outline: [2, 3],
    search: { provider: "local" },
    footer: { message: "Released under the MIT License." },
  },
});
