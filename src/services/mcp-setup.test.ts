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
  MCP_DATA_DIR_PLACEHOLDER,
} from "./mcp-setup";

describe("buildMcpClientConfigJson", () => {
  it("builds stdio mcpServers config with live paths", () => {
    expect(
      buildMcpClientConfigJson({
        command: "/opt/Collector/collector-service-host/collector-mcp",
        dataDir: "/var/lib/collector/data",
      }),
    ).toBe(`{
    "mcpServers": {
        "collector": {
            "command": "/opt/Collector/collector-service-host/collector-mcp",
            "args": [
                "--data-dir",
                "/var/lib/collector/data"
            ]
        }
    }
}
`);
  });

  it("uses placeholders when command or dataDir are missing", () => {
    expect(buildMcpClientConfigJson({})).toBe(`{
    "mcpServers": {
        "collector": {
            "command": "${MCP_COMMAND_PLACEHOLDER}",
            "args": [
                "--data-dir",
                "${MCP_DATA_DIR_PLACEHOLDER}"
            ]
        }
    }
}
`);
  });

  it("mixes live command with data-dir placeholder", () => {
    const json = buildMcpClientConfigJson({
      command: "/opt/Collector/collector-service-host/collector-mcp",
      dataDir: null,
    });
    expect(json).toContain("/opt/Collector/collector-service-host/collector-mcp");
    expect(json).toContain(MCP_DATA_DIR_PLACEHOLDER);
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
    invoke.mockResolvedValue("/opt/Collector/collector-service-host/collector-mcp");
    await expect(getMcpStdioCommand()).resolves.toBe(
      "/opt/Collector/collector-service-host/collector-mcp",
    );
    expect(invoke).toHaveBeenCalledWith("get_mcp_stdio_command");
  });
});
