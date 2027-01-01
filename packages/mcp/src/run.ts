/**
 * `collector-mcp` — stdio MCP over the local Collector agent IPC (#556 / #1015).
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { McpEndpointError, parseMcpEndpointArgs } from "./endpoint.js";
import { createMcpHostSession, formatMcpError } from "./host-session.js";
import { createCollectorMcpServer } from "./server.js";

export type RunCollectorMcpIo = {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
};

/**
 * Parse args (must have zero connection flags), create lazy IPC session,
 * attach stdio MCP transport.
 */
export async function runCollectorMcp(
  argv: string[],
  io: RunCollectorMcpIo = {
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  },
): Promise<number> {
  let parsed: ReturnType<typeof parseMcpEndpointArgs>;
  try {
    parsed = parseMcpEndpointArgs(argv);
  } catch (error) {
    const message =
      error instanceof McpEndpointError ? error.message : String(error);
    io.stderr(message);
    return 2;
  }

  let session;
  try {
    session = await createMcpHostSession(parsed);
  } catch (error) {
    io.stderr(formatMcpError(error));
    return 1;
  }

  const server = createCollectorMcpServer(session);
  const stdioTransport = new StdioServerTransport();
  await server.connect(stdioTransport);
  return 0;
}
