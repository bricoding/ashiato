import type { Decorator, Preview } from "@storybook/web-components-vite";
import "../dist-tokens/ashiato.css";
// The grocery example's two brand themes. Brand themes are site data, not package exports (the
// contract skill, §3), so the package has none of its own; Storybook borrows the example's compiled
// CSS to show the elements under two real brands. Storybook only: nothing in src/ imports them.
import "../../../examples/grocery/tokens/fresh.css";
import "../../../examples/grocery/tokens/northwind.css";
import "./preview.css";

// "default" sets no brand class, so the package's own tokens (dist-tokens/ashiato.css) show.
const BRANDS = { default: "", fresh: "brand-fresh", northwind: "brand-northwind" } as const;

/**
 * Reduced motion can't be switched from page script: the elements read `prefers-reduced-motion`
 * inside their shadow roots. The toggle stands in for it by turning animation and transitions off in
 * the preview, light DOM and shadow roots alike. To check the elements' own media query, turn on
 * reduced motion in the OS or in DevTools (Rendering → Emulate CSS media feature).
 */
const still = new CSSStyleSheet();

still.replaceSync("*, *::before, *::after { animation: none !important; transition: none !important; }");

const reduce = (root: Element, on: boolean) => {
  for (const el of [root, ...root.querySelectorAll("*")]) {
    const shadow = el.shadowRoot;

    if (!shadow) continue;
    const sheets = shadow.adoptedStyleSheets.filter((s) => s !== still);
    shadow.adoptedStyleSheets = on ? [...sheets, still] : sheets;
  }
};

const withTheme: Decorator = (story, context) => {
  const { brand, scheme, motion } = context.globals as {
    brand: keyof typeof BRANDS;
    scheme: "light" | "dark";
    motion: "full" | "reduced";
  };

  document.documentElement.dataset.theme = scheme;
  const reduced = motion === "reduced";
  document.documentElement.toggleAttribute("data-reduced-motion", reduced);
  const wrap = document.createElement("div");
  wrap.className = `ashi-preview ${BRANDS[brand] ?? BRANDS.default}`.trim();
  const out = story();

  if (out instanceof Node) wrap.append(out);
  // Shadow roots exist once the elements are connected.
  requestAnimationFrame(() => reduce(wrap, reduced));

  return wrap;
};

const preview: Preview = {
  globalTypes: {
    brand: {
      description: "Brand theme (the grocery example's DTCG themes)",
      toolbar: {
        title: "Brand",
        icon: "paintbrush",
        items: [
          { value: "default", title: "Default (no brand)" },
          { value: "fresh", title: "Fresh Market" },
          { value: "northwind", title: "Northwind Grocer" },
        ],
        dynamicTitle: true,
      },
    },
    scheme: {
      description: "Colour scheme",
      toolbar: {
        title: "Scheme",
        icon: "mirror",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
    motion: {
      description: "Reduced motion (stands in for prefers-reduced-motion)",
      toolbar: {
        title: "Motion",
        icon: "play",
        items: [
          { value: "full", title: "Full motion" },
          { value: "reduced", title: "Reduced motion" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { brand: "default", scheme: "light", motion: "full" },
  decorators: [withTheme],
};

export default preview;
