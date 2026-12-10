// The sample server for desktop MCP hosts that launch a local program (Claude Desktop): MCP over stdio, passed to
// the running server's /mcp endpoint with the bearer token. Start the server first, with the same token:
//
//   ASHIATO_MCP_TOKEN=<token> pnpm --dir examples/mcp-server start
//   ASHIATO_MCP_TOKEN=<token> node examples/mcp-server/bin/stdio.ts
//
// Env: ASHIATO_MCP_TOKEN (required), ASHIATO_MCP_URL (default http://localhost:4311/mcp, or the port in
// ASHIATO_MCP_PORT). Errors go to stderr; stdout carries only the protocol.
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { bridge } from "../src/stdio-bridge.ts";

const token = process.env.ASHIATO_MCP_TOKEN;

if (!token) {
  process.stderr.write("Set ASHIATO_MCP_TOKEN to the token the sample server was started with.\n");

  process.exit(1);
}

const url = new URL(process.env.ASHIATO_MCP_URL || `http://localhost:${process.env.ASHIATO_MCP_PORT || 4311}/mcp`);

const local = new StdioServerTransport();

await bridge(local, {
  url,
  token,
  log: (line) => process.stderr.write(`ashiato bridge: ${line}\n`),
  onclose: () => process.exit(0),
});
