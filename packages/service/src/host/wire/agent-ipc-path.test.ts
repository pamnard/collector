import { mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ensureAgentIpcServerEndpoint,
  isNamedPipePath,
  resolveAgentIpcPath,
  TEST_AGENT_IPC_PATH_ENV,
} from "./agent-ipc-path.js";

describe("agent-ipc-path", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses XDG_RUNTIME_DIR on Linux when set", () => {
    expect(
      resolveAgentIpcPath({
        platform: "linux",
        env: { XDG_RUNTIME_DIR: "/run/user/1000" },
      }),
    ).toBe("/run/user/1000/com.collector.app/agent.sock");
  });

  it("falls back to /tmp/com.collector.app-<uid>/agent.sock when XDG_RUNTIME_DIR is absent", () => {
    expect(
      resolveAgentIpcPath({
        platform: "linux",
        env: {},
        uid: 1000,
      }),
    ).toBe("/tmp/com.collector.app-1000/agent.sock");
  });

  it("uses /tmp/com.collector.app-<uid>/agent.sock on macOS", () => {
    expect(
      resolveAgentIpcPath({
        platform: "darwin",
        env: {},
        uid: 501,
      }),
    ).toBe("/tmp/com.collector.app-501/agent.sock");
  });

  it("uses user-scoped Named Pipe on Windows", () => {
    const pipe = resolveAgentIpcPath({
      platform: "win32",
      env: {},
      username: "alice.dev",
    });
    expect(pipe).toBe("\\\\.\\pipe\\com.collector.app-alice.dev-agent");
    expect(isNamedPipePath(pipe)).toBe(true);
  });

  it("honors internal test override env when set", () => {
    expect(
      resolveAgentIpcPath({
        platform: "linux",
        env: { [TEST_AGENT_IPC_PATH_ENV]: "/tmp/custom-test.sock" },
      }),
    ).toBe("/tmp/custom-test.sock");
  });

  it("creates 0700 directory and refuses symlinked dir, non-socket file, or live socket", async () => {
    if (process.platform === "win32") {
      return;
    }
    const base = mkdtempSync(join(tmpdir(), "collector-ipc-test-"));
    dirs.push(base);

    const sockPath = join(base, "runtime", "agent.sock");
    await ensureAgentIpcServerEndpoint(sockPath);
    expect(statSync(join(base, "runtime")).mode & 0o777).toBe(0o700);

    // Live listener must not be unlinked or stolen.
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(sockPath, resolve));
    try {
      await expect(ensureAgentIpcServerEndpoint(sockPath)).rejects.toThrow(/already in use/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    writeFileSync(sockPath, "not-a-socket", "utf8");
    await expect(ensureAgentIpcServerEndpoint(sockPath)).rejects.toThrow(/non-socket/);

    const realDir = join(base, "real");
    const linkDir = join(base, "link");
    writeFileSync(realDir, "x", "utf8");
    symlinkSync(realDir, linkDir);
    await expect(ensureAgentIpcServerEndpoint(join(linkDir, "agent.sock"))).rejects.toThrow(
      /not a regular directory/,
    );
  });
});
