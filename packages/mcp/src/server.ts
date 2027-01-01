/**
 * MCP tool registration over the scoped local agent IPC (#174/#556/#826/#1015).
 * Thin adapter only — never opens SQLite.
 */

import type { CollectorHostServiceClient } from "@collector/client";
import {
  McpServer,
  type ToolCallback,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ZodRawShape } from "zod";
import { formatMcpError, type McpHostSession } from "./host-session.js";
import {
  COLLECTOR_MCP_TOOL_DEFS,
  createToolParams,
} from "./mcp-tool-defs.js";
import { COLLECTOR_MCP_TOOL_RUNS } from "./mcp-tool-runs.js";

function textResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text:
          typeof payload === "string" ? payload : JSON.stringify(payload),
      },
    ],
  };
}

function errorResult(error: unknown) {
  return {
    content: [{ type: "text" as const, text: formatMcpError(error) }],
    isError: true as const,
  };
}

async function runTool(
  session: McpHostSession,
  fn: (client: CollectorHostServiceClient) => Promise<unknown>,
) {
  try {
    return textResult(await session.withReconnect(fn));
  } catch (error) {
    return errorResult(error);
  }
}

export function createCollectorMcpServer(session: McpHostSession): McpServer {
  const server = new McpServer({
    name: "collector",
    version: "0.1.0",
  });
  const params = createToolParams();

  for (const def of COLLECTOR_MCP_TOOL_DEFS) {
    const inputSchema = def.buildSchema(params);
    const run = COLLECTOR_MCP_TOOL_RUNS[def.name];
    const handler = (async (args: Record<string, unknown>) =>
      runTool(session, (client) => run(args, client))) as unknown as ToolCallback<ZodRawShape>;
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema,
      },
      handler,
    );
  }

  return server;
}
