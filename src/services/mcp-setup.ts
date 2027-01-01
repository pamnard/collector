/**
 * Settings → MCP setup helpers (#1015).
 *
 * Packaged `collector-mcp` path comes from Tauri; zero flags needed (`args: []`).
 */

import { invoke, isTauri } from "@tauri-apps/api/core";

export const MCP_COMMAND_PLACEHOLDER = "__COLLECTOR_MCP_COMMAND__";

export async function getMcpStdioCommand(): Promise<string | null> {
  if (!isTauri()) {
    return null;
  }
  return invoke<string | null>("get_mcp_stdio_command");
}

export function buildMcpClientConfigJson(options: {
  command?: string | null;
} = {}): string {
  const command =
    options.command && options.command.trim()
      ? options.command.trim()
      : MCP_COMMAND_PLACEHOLDER;
  return `${JSON.stringify(
    {
      mcpServers: {
        collector: {
          command,
          args: [],
        },
      },
    },
    null,
    4,
  )}\n`;
}
