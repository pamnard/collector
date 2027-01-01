/**
 * Zero-flag local IPC endpoint resolution for `collector-mcp` (#556 / #1015).
 *
 * Rejects legacy `--data-dir` / `--base-url` / `--token` flags and connects
 * automatically to the scoped local IPC endpoint.
 */

import { resolveAgentIpcPath } from "@collector/service/host-credentials";

export class McpEndpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpEndpointError";
  }
}

export type ParsedMcpEndpointArgs = {
  socketPath?: string;
};

export type McpHostEndpoint = {
  socketPath: string;
};

const FORBIDDEN_FLAGS = new Set(["--base-url", "--data-dir", "--token"]);

export function parseMcpEndpointArgs(argv: string[]): ParsedMcpEndpointArgs {
  for (const arg of argv) {
    const flag = arg.split("=")[0] ?? arg;
    if (FORBIDDEN_FLAGS.has(flag)) {
      throw new McpEndpointError(
        `Flag ${flag} is no longer supported; collector-mcp connects automatically`,
      );
    }
    if (arg.startsWith("-")) {
      throw new McpEndpointError(`Unknown option: ${arg}`);
    }
  }
  return {};
}

export async function resolveMcpHostEndpoint(
  options: ParsedMcpEndpointArgs = {},
): Promise<McpHostEndpoint> {
  const socketPath = options.socketPath?.trim() || resolveAgentIpcPath();
  return { socketPath };
}
