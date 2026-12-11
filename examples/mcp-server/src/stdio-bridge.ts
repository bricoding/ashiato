// Passes MCP messages between a local transport (stdio, for a desktop host such as Claude Desktop) and this
// server's /mcp endpoint over Streamable HTTP, adding the person's bearer token. It forwards messages as they are,
// so tools, `ui://` resources and `_meta` reach the host unchanged; it adds and drops nothing.
import { StreamableHTTPClientTransport, isJSONRPCRequest } from "@modelcontextprotocol/client";
import type {
  FetchLike,
  JSONRPCMessage,
  StreamableHTTPClientTransportOptions,
  Transport,
} from "@modelcontextprotocol/client";

export interface BridgeOptions {
  /** The server's MCP endpoint, for example http://localhost:4311/mcp. */
  url: URL;
  /** The person's MCP bearer token. */
  token: string;
  /** For tests: calls the server in-process. */
  fetch?: FetchLike;
  /** Where errors go. Never stdout: that is the protocol. */
  log?: (line: string) => void;
  /** Called once, when either end closes. */
  onclose?: () => void;
}

/** Connects `local` to the server and resolves once both ends are started. Closing either end closes the other. */
export async function bridge(local: Transport, o: BridgeOptions): Promise<void> {
  const log = o.log ?? (() => {});

  const options: StreamableHTTPClientTransportOptions = { authProvider: { token: async () => o.token } };

  if (o.fetch) options.fetch = o.fetch;

  const remote = new StreamableHTTPClientTransport(o.url, options);

  let closed = false;

  const closeBoth = () => {
    if (closed) return;

    closed = true;

    void local.close();

    void remote.close();

    o.onclose?.();
  };

  local.onmessage = (message: JSONRPCMessage) => {
    remote.send(message).catch((error: Error) => {
      log(`Could not reach ${o.url.href}: ${error.message}`);

      // A request that never gets an answer would leave the host waiting, so answer it with the error.
      if (isJSONRPCRequest(message))
        void local.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32000, message: `The Ashiato sample server could not be reached: ${error.message}` },
        });
    });
  };

  remote.onmessage = (message: JSONRPCMessage) => void local.send(message);

  local.onerror = (error: Error) => log(`Host side: ${error.message}`);

  remote.onerror = (error: Error) => log(`Server side: ${error.message}`);

  local.onclose = closeBoth;

  remote.onclose = closeBoth;

  await remote.start();

  await local.start();
}
