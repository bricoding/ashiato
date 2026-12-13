import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import type { Plugin } from "vite";
import { toNode } from "../src/node.js";
import type { RemoteHandler } from "../src/server.js";

const root = fileURLToPath(new URL(".", import.meta.url));

/** Serves fixtures/server.ts (the session ledgers and `remote()`) as dev-server middleware. */
function fixtureServer(): Plugin {
  return {
    name: "ashiato-remote-fixture",
    configureServer(server) {
      let loaded: Promise<RemoteHandler> | undefined;

      const handler: RemoteHandler = async (req) => {
        loaded ??= server.ssrLoadModule("/server.ts").then((m) => (m as { handle: RemoteHandler }).handle);

        return (await loaded)(req);
      };

      server.middlewares.use(toNode(handler, { match: (p) => p.startsWith("/fixture/") || p.startsWith("/ashiato/") }));
    },
  };
}

export default defineConfig({
  root,
  plugins: [fixtureServer()],
});
