/**
 * `collector-mcp` — stdio MCP over the living domain host HTTP API (#556).
 * Never opens SQLite; dials an already-running host only.
 */

import { formatHostConnectFailure } from "@collector/service/host-credentials";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { existsSync } from "node:fs";
import {
  McpEndpointError,
  parseMcpEndpointArgs,
} from "./endpoint.js";
import { createMcpHostSession } from "./host-session.js";
import { createCollectorMcpServer } from "./server.js";

export type RunCollectorMcpIo = {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
};

function isDataDirOnly(parsed: {
  baseUrl?: string;
  dataDir?: string;
  token?: string;
}): boolean {
  return (
    parsed.token === undefined &&
    parsed.baseUrl === undefined &&
    parsed.dataDir !== undefined &&
    parsed.dataDir.trim() !== ""
  );
}

/**
 * Parse args, dial the living host over HTTP (or lazy for --data-dir only),
 * attach stdio MCP transport.
 * Returns process exit code (0 = connected and serving; non-zero = failure).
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

  if (isDataDirOnly(parsed)) {
    const dataDir = parsed.dataDir!.trim();
    if (!existsSync(dataDir)) {
      io.stderr(`data-dir does not exist: ${dataDir}`);
      return 2;
    }
  }

  let session;
  try {
    session = await createMcpHostSession(parsed, {
      lazy: isDataDirOnly(parsed),
    });
  } catch (error) {
    if (error instanceof McpEndpointError) {
      io.stderr(error.message);
      return 2;
    }
    const endpointLabel =
      parsed.baseUrl?.trim() ||
      parsed.dataDir?.trim() ||
      "Collector host";
    io.stderr(formatHostConnectFailure(error, endpointLabel));
    return 1;
  }

  const server = createCollectorMcpServer(session);
  const stdioTransport = new StdioServerTransport();
  await server.connect(stdioTransport);
  return 0;
}
