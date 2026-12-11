import { describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { CAPABILITY_META, REVIEW_MIME, REVIEW_URI } from "@ashiato/mcp-app";
import { bridge } from "../src/stdio-bridge.ts";
import { ANA, ORIGIN, agent, call, makeApp } from "./helpers.ts";

/** A host's client on one end of an in-memory pair, the bridge on the other, the server in-process. */
async function viaBridge(token: string, onclose?: () => void) {
  const app = makeApp();
  const [hostSide, bridgeSide] = InMemoryTransport.createLinkedPair();
  const log = vi.fn();

  await bridge(bridgeSide, {
    url: new URL(`${ORIGIN}/mcp`),
    token,
    fetch: (url, init) => call(app, new Request(url, init)),
    log,
    onclose,
  });

  const host = new Client({ name: "desktop-host", version: "0.0.0" });

  return { app, host, hostSide, log };
}

describe("stdio bridge", () => {
  it("passes tools, the panel resource and results through unchanged", async () => {
    const { app, host, hostSide } = await viaBridge(ANA.mcpToken);

    await host.connect(hostSide);

    const direct = await agent(app);

    expect((await host.listTools()).tools).toEqual((await direct.listTools()).tools);

    expect((await host.readResource({ uri: REVIEW_URI })).contents[0]).toMatchObject({
      mimeType: REVIEW_MIME,
      text: expect.stringContaining("<ashi-review"),
    });

    const r = await host.callTool({ name: "get_order_history", arguments: {} });

    expect(r.isError).toBeFalsy();

    expect(r).toMatchObject({
      structuredContent: { ashiato: expect.anything() },
      _meta: { [CAPABILITY_META]: expect.anything() },
    });
  });

  it("answers the host with an error, instead of leaving it waiting, when the token is wrong", async () => {
    const { host, hostSide, log } = await viaBridge("not-the-token");

    await expect(host.connect(hostSide)).rejects.toThrow(/could not be reached/);

    expect(log).toHaveBeenCalled();
  });

  it("closes the server side and calls onclose when the host goes away", async () => {
    const onclose = vi.fn();
    const { host, hostSide } = await viaBridge(ANA.mcpToken, onclose);

    await host.connect(hostSide);

    await host.close();

    await vi.waitFor(() => expect(onclose).toHaveBeenCalledTimes(1));
  });
});
