import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The fake MCP Apps host, on its own origin (ASHIATO_MCP_HOST_PORT, default 4312).
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  server: { port: Number(process.env.ASHIATO_MCP_HOST_PORT ?? 4312), strictPort: true },
});
