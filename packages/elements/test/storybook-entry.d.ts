// The web-components renderer's preview entry ships without types; the stories test only passes it on.
declare module "@storybook/web-components/entry-preview" {
  export const render: unknown;
  export const renderToCanvas: unknown;
  export const parameters: Record<string, unknown>;
}

// Storybook preview imports token CSS for its side effects.
declare module "*.css";
