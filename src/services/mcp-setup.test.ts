import { beforeEach, describe, expect, it, vi } from "vitest";

const isTauri = vi.fn(() => false);
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => isTauri(),
  invoke: (...args: unknown[]) => invoke(...args),
}));

import {
  buildMcpClientConfigJson,
  getMcpStdioCommand,
  MCP_COMMAND_PLACEHOLDER,
} from "./mcp-setup";

describe("buildMcpClientConfigJson", () => {
  it("builds zero-flag stdio mcpServers config with live command", () => {
    expect(
      buildMcpClientConfigJson({
        command: "/home/user/.local/bin/collector-mcp",
      }),
    ).toBe(`{
    "mcpServers": {
        "collector": {
            "command": "/home/user/.local/bin/collector-mcp",
            "args": []
        }
    }
}
`);
  });

  it("uses placeholder when command is missing", () => {
    expect(buildMcpClientConfigJson({})).toBe(`{
    "mcpServers": {
        "collector": {
            "command": "${MCP_COMMAND_PLACEHOLDER}",
            "args": []
        }
    }
}
`);
  });
});

describe("getMcpStdioCommand", () => {
  beforeEach(() => {
    isTauri.mockReset();
    invoke.mockReset();
    isTauri.mockReturnValue(false);
  });

  it("returns null outside Tauri", async () => {
    await expect(getMcpStdioCommand()).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("invokes get_mcp_stdio_command inside Tauri", async () => {
    isTauri.mockReturnValue(true);
    invoke.mockResolvedValue("/home/user/.local/bin/collector-mcp");
    await expect(getMcpStdioCommand()).resolves.toBe(
      "/home/user/.local/bin/collector-mcp",
    );
    expect(invoke).toHaveBeenCalledWith("get_mcp_stdio_command");
  });
});
