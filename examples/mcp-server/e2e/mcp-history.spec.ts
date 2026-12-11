// D49, D54: the person comes back to a run on the history page (the receipt's link), with no agent
// running. The page passes verifyRun's no-run mode, and an undo there reaches the server ledger.
// Runs after mcp-app.spec.ts (same server, one person): it finishes any run still going first.
import { expect, test } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { verifyRun } from "@ashiato/verify";

const SITE = `http://localhost:${process.env.ASHIATO_MCP_PORT ?? 4311}`;

test("the history page for a finished run passes verifyRun's no-run mode, and its undo reaches the server", async ({
  page,
}) => {
  const client = new Client({ name: "e2e-history-agent", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), {
      authProvider: { token: async () => process.env.ASHIATO_MCP_TOKEN! },
    }),
  );

  try {
    await client.callTool({ name: "review_cart_changes", arguments: {} }); // end a run left going
    await client.callTool({ name: "add_to_cart", arguments: { sku: "bananas", qty: 1 } });
    await client.callTool({ name: "add_to_cart", arguments: { sku: "spinach", qty: 1 } });
    await client.callTool({ name: "review_cart_changes", arguments: {} });

    await page.goto(SITE);
    await page.getByLabel("Sign-in code").fill(process.env.ASHIATO_MCP_SIGNIN_CODE!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForFunction(() => !!window.mcpSite?.remote);

    // The person's runs, newest first: the one just finished.
    const runs = (await page.evaluate(() => fetch("/history").then((r) => r.json()))) as {
      runs: { id: string; href: string; intent: string }[];
    };

    const run = runs.runs[0]!;
    await page.goto(run.href);
    await page.evaluate(() => window.mcpHistory.ready);

    const records = () => page.evaluate(() => window.mcpHistory.remote!.current());

    const report = await verifyRun(page, {
      scope: page.locator("main"),
      focus: page.locator("#history-title"),
      records,
      review: page.locator("ashi-review"),
      settleMs: 800,
    });

    expect(report.failures).toEqual([]);
    expect(report.records.filter((r) => r.batch === run.id).map((r) => r.summary)).toEqual([
      "Added Bananas",
      "Added Baby spinach",
    ]);

    // An undo here is the person's, on the server ledger: the agent's next result counts it.
    await page.locator("ashi-review").getByRole("button", { name: "Undo: Added Bananas" }).click();
    await expect
      .poll(async () => (await records()).find((r) => r.summary === "Added Bananas")?.status)
      .toBe("reverted");

    // The MCP bearer token reaches none of it.
    const res = await fetch(`${SITE}/history/${run.id}/state`, {
      headers: { authorization: `Bearer ${process.env.ASHIATO_MCP_TOKEN}`, "x-ashiato": "1", origin: SITE },
    });

    expect(res.status).toBe(403);
  } finally {
    await client.close();
  }
});
