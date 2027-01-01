/**
 * runCollectorMcp against a live host + real createCollectorMcpServer (#900 / #1015).
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startServiceHost, TEST_AGENT_IPC_PATH_ENV } from "@collector/service/host";
import { runCollectorMcp } from "./run.js";

const stdioBridge: { client: InMemoryTransport | null } = { client: null };

vi.mock("@modelcontextprotocol/sdk/server/stdio.js", async () => {
  const { InMemoryTransport: Memory } = await import(
    "@modelcontextprotocol/sdk/inMemory.js"
  );
  return {
    StdioServerTransport: class {
      constructor() {
        const [client, server] = Memory.createLinkedPair();
        stdioBridge.client = client;
        return server;
      }
    },
  };
});

const dirs: string[] = [];
const prevIpcEnv = process.env[TEST_AGENT_IPC_PATH_ENV];

afterEach(() => {
  stdioBridge.client = null;
  if (prevIpcEnv === undefined) {
    delete process.env[TEST_AGENT_IPC_PATH_ENV];
  } else {
    process.env[TEST_AGENT_IPC_PATH_ENV] = prevIpcEnv;
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function silenceIo() {
  const stderr: string[] = [];
  return {
    stderr,
    io: {
      stdout: () => {},
      stderr: (line: string) => {
        stderr.push(line);
      },
    },
  };
}

function mcpText(result: { content: unknown }): string {
  const block = (result.content as { text?: string }[])[0];
  if (block?.text === undefined) {
    throw new Error("expected MCP text content block");
  }
  return block.text;
}

describe("runCollectorMcp (#556 / #888 / #900 / #1015)", () => {
  it("rejects legacy connection flags with exit 2", async () => {
    for (const argv of [
      ["--data-dir", "/tmp/x"],
      ["--base-url", "http://127.0.0.1:9"],
      ["--token", "secret"],
    ]) {
      const { stderr, io } = silenceIo();
      const code = await runCollectorMcp(argv, io);
      expect(code).toBe(2);
      expect(stderr.join("\n")).toMatch(/no longer supported/i);
      expect(stdioBridge.client).toBeNull();
    }
  });

  it("starts lazily with zero flags when Collector is closed and reports Collector is not running on tool call", async () => {
    const ipcDir = tempDir("collector-mcp-down-");
    process.env[TEST_AGENT_IPC_PATH_ENV] =
      process.platform === "win32"
        ? `\\\\.\\pipe\\collector-mcp-down-${Date.now()}`
        : join(ipcDir, "missing.sock");

    const { io } = silenceIo();
    const code = await runCollectorMcp([], io);
    expect(code).toBe(0);
    expect(stdioBridge.client).not.toBeNull();

    const mcpClient = new Client({ name: "test", version: "0.1.0" });
    await mcpClient.connect(stdioBridge.client!);
    try {
      const tools = await mcpClient.listTools();
      expect(tools.tools.some((t) => t.name === "collector_health")).toBe(true);

      const healthRes = await mcpClient.callTool({
        name: "collector_health",
        arguments: {},
      });
      expect(healthRes.isError).toBe(true);
      expect(mcpText(healthRes)).toBe("Collector is not running");
    } finally {
      await mcpClient.close();
    }
  });

  it("connects with zero flags to live host IPC and strips absolute_path from media", async () => {
    const dataDir = tempDir("collector-mcp-live-data-");
    const ipcDir = tempDir("collector-mcp-live-ipc-");
    const sockPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\collector-mcp-live-${Date.now()}`
        : join(ipcDir, "agent.sock");
    process.env[TEST_AGENT_IPC_PATH_ENV] = sockPath;

    const host = await startServiceHost({
      dataDir,
      port: 0,
      agentIpcPath: sockPath,
    });
    try {
      const { io } = silenceIo();
      const code = await runCollectorMcp([], io);
      expect(code).toBe(0);

      const mcpClient = new Client({ name: "test", version: "0.1.0" });
      await mcpClient.connect(stdioBridge.client!);
      try {
        const health = await mcpClient.callTool({
          name: "collector_health",
          arguments: {},
        });
        expect(health.isError).not.toBe(true);
        expect(JSON.parse(mcpText(health))).toMatchObject({
          ok: true,
          healthy: true,
        });

        const created = await mcpClient.callTool({
          name: "collector_create_item",
          arguments: {
            title: "IPC MCP Note",
            content_type: "note",
            content: "hello",
          },
        });
        const item = JSON.parse(mcpText(created)) as { id: string };

        const attached = await mcpClient.callTool({
          name: "collector_attach_media",
          arguments: {
            itemId: item.id,
            filename: "sample.png",
            dataBase64:
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          },
        });
        const media = JSON.parse(mcpText(attached)) as Record<string, unknown>;
        expect(media).not.toHaveProperty("absolute_path");

        const listed = await mcpClient.callTool({
          name: "collector_list_item_media",
          arguments: { itemId: item.id },
        });
        const listedArr = JSON.parse(mcpText(listed)) as Array<
          Record<string, unknown>
        >;
        expect(listedArr).toHaveLength(1);
        expect(listedArr[0]).not.toHaveProperty("absolute_path");
      } finally {
        await mcpClient.close();
      }
    } finally {
      await host.close();
    }
  });
});
