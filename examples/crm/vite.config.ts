import { defineConfig } from "vite";

// The hosted demo (`vite build`) is served at /ashiato/demo/ on the docs site: static files, no server.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/ashiato/demo/" : "/",
}));
