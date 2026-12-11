// Test helpers shared with packages/verify-sr's harness: the MCP agent client and the fake host's wiring.
// Kept here so the MCP client and the MCP App packages resolve from this example's own dependencies.
import type { Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { APP_TOOLS, CAPABILITY_META, REVIEW_URI } from "@ashiato/mcp-app";

export { statusOf } from "@ashiato/mcp-app";

export type { ReviewView, ToolResultLike } from "@ashiato/mcp-app";

export type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

export async function mcpAgent(site: string, token: string): Promise<Client> {
  const client = new Client({ name: "e2e-agent", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${site}/mcp`), { authProvider: { token: async () => token } }),
  );

  return client;
}

/** Wires the host page's MCP calls and app-tool list to `client`. Call before the page loads. */
export async function wireHost(page: Page, client: Client): Promise<void> {
  await page.exposeFunction("hostCallTool", (p: { name: string; arguments?: Record<string, unknown> }) =>
    client.callTool(p),
  );
  await page.exposeFunction("hostAppTools", async () => {
    const { tools } = await client.listTools();

    return tools
      .filter((t) =>
        ((t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility ?? ["model", "app"]).includes(
          "app",
        ),
      )
      .map((t) => t.name);
  });
}

export const panelHtml = async (client: Client) =>
  ((await client.readResource({ uri: REVIEW_URI })).contents[0] as { text: string }).text;

/**
 * Undoes the run `finish` ended (the panel's own "Undo all"), which also declines its held order (D45),
 * so the next run on this server starts with nothing undecided before it.
 */
export async function undoRun(client: Client, finish: ToolResult): Promise<void> {
  const token = (finish._meta as Record<string, { token: string }> | undefined)?.[CAPABILITY_META]?.token;

  if (token) await client.callTool({ name: APP_TOOLS.revertAll, arguments: { token } });
}
