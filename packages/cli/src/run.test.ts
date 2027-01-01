import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostWireError } from "@collector/service/host-credentials";

const createAgentIpcTransport = vi.fn();
const createCollectorHostServiceClient = vi.fn();

vi.mock("@collector/client", () => ({
  createCollectorHostServiceClient: (...args: unknown[]) =>
    createCollectorHostServiceClient(...args),
}));

vi.mock("@collector/client/node", () => ({
  createAgentIpcTransport: (...args: unknown[]) =>
    createAgentIpcTransport(...args),
}));

import { runCollectorCli } from "./run.js";

describe("runCollectorCli unit smoke (#1015)", () => {
  beforeEach(() => {
    createAgentIpcTransport.mockReset();
    createCollectorHostServiceClient.mockReset();
  });

  it("returns exit 2 on usage errors without dialing host", async () => {
    const stderr: string[] = [];
    const code = await runCollectorCli([], {
      stdout: () => {},
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(2);
    expect(stderr.join("\n").length).toBeGreaterThan(0);
    expect(createAgentIpcTransport).not.toHaveBeenCalled();
  });

  it("prints help on stdout with exit 0 without dialing host", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runCollectorCli(["--help"], {
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout.join("\n")).not.toContain("--base-url");
    expect(stdout.join("\n")).toContain("health");
    expect(createAgentIpcTransport).not.toHaveBeenCalled();
  });

  it("returns exit 1 with sanitized Collector is not running on connect failure", async () => {
    createAgentIpcTransport.mockRejectedValue(
      new HostWireError({
        layer: "transport",
        code: "not_connected",
        message: "Collector is not running",
      }),
    );
    const stderr: string[] = [];
    const code = await runCollectorCli(["health"], {
      stdout: () => {},
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(1);
    expect(stderr.join("\n")).toBe("Collector is not running");
  });

  it("health succeeds and closes the client", async () => {
    const close = vi.fn(async () => undefined);
    const health = vi.fn(async () => ({
      ok: true,
      status: "healthy",
      open: true,
      healthy: true,
    }));
    createAgentIpcTransport.mockResolvedValue({});
    createCollectorHostServiceClient.mockReturnValue({ health, close });

    const stdout: string[] = [];
    const code = await runCollectorCli(["health"], {
      stdout: (line) => stdout.push(line),
      stderr: () => {},
    });
    expect(code).toBe(0);
    expect(JSON.parse(stdout.join("\n"))).toEqual({
      ok: true,
      status: "healthy",
      open: true,
      healthy: true,
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("create-item forwards fields then closes", async () => {
    const close = vi.fn(async () => undefined);
    const createItem = vi.fn(async (input) => ({
      id: "new-id",
      ...input,
    }));
    createAgentIpcTransport.mockResolvedValue({});
    createCollectorHostServiceClient.mockReturnValue({
      items: { createItem },
      close,
    });

    const stdout: string[] = [];
    const code = await runCollectorCli(
      ["create-item", "--title", "CLI note", "--type", "note", "--content", "body"],
      {
        stdout: (line) => stdout.push(line),
        stderr: () => {},
      },
    );
    expect(code).toBe(0);
    expect(createItem).toHaveBeenCalledWith({
      title: "CLI note",
      content_type: "note",
      content: "body",
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("import-folder --wait exits 1 when result.failed > 0", async () => {
    const close = vi.fn(async () => undefined);
    const importFolder = vi.fn(async () => ({ jobId: "job-1" }));
    const getImportFolderJob = vi.fn(async () => ({
      jobId: "job-1",
      status: "succeeded",
      result: {
        createdIds: [],
        skippedIds: [],
        failures: [{ relativePath: "bad.bin", error: "unsupported" }],
        created: 0,
        skipped: 0,
        failed: 1,
        status: "failed",
      },
    }));
    createAgentIpcTransport.mockResolvedValue({});
    createCollectorHostServiceClient.mockReturnValue({
      items: { importFolder, getImportFolderJob },
      close,
    });

    const stdout: string[] = [];
    const code = await runCollectorCli(
      ["import-folder", "--path", "/tmp/drop", "--wait"],
      {
        stdout: (line) => stdout.push(line),
        stderr: () => {},
      },
    );
    expect(code).toBe(1);
    expect(JSON.parse(stdout.join("\n")).result.failed).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
