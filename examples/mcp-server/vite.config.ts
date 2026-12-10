// The sample server's one process: Vite serves the site page (index.html, page/), and the app
// (src/app.ts: /mcp, /signin, /api/*, /ashiato/*, /history, /history/*, /confirm/<id>) runs as middleware in front of it. Loaded with
// ssrLoadModule so it can import the workspace's TypeScript sources.
//
// Env: ASHIATO_MCP_PORT (default 4311). ASHIATO_MCP_TOKEN fixes the MCP bearer token, ASHIATO_MCP_SIGNIN_CODE and
// ASHIATO_MCP_ENROL_CODE fix the one-time codes (tests); otherwise each is made up and printed here.
// ASHIATO_MCP_BASELINE=1 serves the agent tools without Ashiato (src/baseline.ts), to compare in a host.
// ASHIATO_MCP_IDLE_MS shortens the run's idle end (tests). ASHIATO_MCP_PHONE_FILE: where the fake phone's messages are
// also written, one JSON per line (tests).
import { randomBytes } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import type { Plugin } from "vite";
import { toNode } from "@ashiato/remote/node";
import type { RemoteHandler } from "@ashiato/remote/server";

const PORT = Number(process.env.ASHIATO_MCP_PORT ?? 4311);

function mcpServer(): Plugin {
  return {
    name: "ashiato-mcp-server",
    configureServer(server) {
      const log = (m: string) => server.config.logger.info(m);
      const origin = `http://localhost:${PORT}`;
      const token = process.env.ASHIATO_MCP_TOKEN || randomBytes(24).toString("base64url");
      const baseline = process.env.ASHIATO_MCP_BASELINE === "1";
      let app: Promise<{ fetch: RemoteHandler }> | undefined;

      const load = () =>
        (app ??= server.ssrLoadModule("/src/app.ts").then((m) => {
          const createApp = (m as typeof import("./src/app.ts")).createApp;
          log(`\n  MCP endpoint: ${origin}/mcp`);
          log(`  MCP bearer token: ${process.env.ASHIATO_MCP_TOKEN ? "from ASHIATO_MCP_TOKEN" : token}`);

          if (baseline) log("  Mode: BASELINE (without Ashiato: no ledger records, review panel or confirm step)");

          if (process.env.ASHIATO_MCP_SIGNIN_CODE) log("  Sign-in code: from ASHIATO_MCP_SIGNIN_CODE");

          if (process.env.ASHIATO_MCP_ENROL_CODE) log("  Passkey enrolment code: from ASHIATO_MCP_ENROL_CODE");

          const a = createApp({
            origin,
            baseline,
            people: [
              {
                id: "shopper",
                name: "Shopper",
                mcpToken: token,
                phone: "+1 555 0100",
                signinCode: process.env.ASHIATO_MCP_SIGNIN_CODE || undefined,
                enrolCode: process.env.ASHIATO_MCP_ENROL_CODE || undefined,
              },
            ],
            idleMs: Number(process.env.ASHIATO_MCP_IDLE_MS) || 45_000,
            // D50: the standalone confirm page, and a fake phone: "Send to my phone" prints the message here.
            confirmPage: async () =>
              server.transformIndexHtml(
                "/confirm.html",
                await readFile(fileURLToPath(new URL("./confirm.html", import.meta.url)), "utf8"),
              ),
            phone: async (m) => {
              log(`\n  [fake phone ${m.to}] ${m.text}\n`);

              // The tests read what the phone was sent from this file.
              if (process.env.ASHIATO_MCP_PHONE_FILE)
                await appendFile(process.env.ASHIATO_MCP_PHONE_FILE, `${JSON.stringify(m)}\n`);
            },
            log,
          });

          log("");

          return { fetch: a.fetch };
        }));

      // Load now, so the codes and token are printed at start.
      server.httpServer?.once("listening", () => void load());
      const handler: RemoteHandler = async (req) => (await load()).fetch(req);
      server.middlewares.use(
        toNode(handler, {
          match: (p) =>
            p === "/mcp" ||
            p === "/signin" ||
            p === "/signout" ||
            p.startsWith("/api/") ||
            p.startsWith("/ashiato/") ||
            p === "/history" ||
            p.startsWith("/history/") ||
            p.startsWith("/confirm/"),
        }),
      );
    },
  };
}

export default defineConfig({
  plugins: [mcpServer()],
  server: { port: PORT, strictPort: true },
});
