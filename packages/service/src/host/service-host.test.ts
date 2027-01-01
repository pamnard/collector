import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SERVICE_HOST_PORT,
  SERVICE_HOST_READY_PREFIX,
  formatServiceHostReadyLine,
  resolveServiceHostListenPort,
  startServiceHost,
} from "./service-host.js";

function ipcRequest(
  socketPath: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        socketPath,
        path,
        method,
        headers: payload
          ? {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(payload),
            }
          : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            json: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
              string,
              unknown
            >,
          });
        });
      },
    );
    req.on("error", reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

describe("resolveServiceHostListenPort", () => {
  it("defaults to DEFAULT_SERVICE_HOST_PORT (1421)", () => {
    expect(DEFAULT_SERVICE_HOST_PORT).toBe(1421);
    expect(resolveServiceHostListenPort()).toBe(DEFAULT_SERVICE_HOST_PORT);
    expect(resolveServiceHostListenPort(undefined)).toBe(
      DEFAULT_SERVICE_HOST_PORT,
    );
  });

  it("keeps explicit 0 as ephemeral", () => {
    expect(resolveServiceHostListenPort(0)).toBe(0);
  });

  it("passes through an explicit fixed port", () => {
    expect(resolveServiceHostListenPort(9999)).toBe(9999);
  });
});

describe("startServiceHost", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps credentials in memory, removes legacy files, and exposes scoped agent IPC", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "collector-service-host-"));
    dirs.push(dataDir);
    const ipcDir = mkdtempSync(join(tmpdir(), "collector-agent-ipc-"));
    dirs.push(ipcDir);
    const agentSock =
      process.platform === "win32"
        ? `\\\\.\\pipe\\collector-test-${Date.now()}`
        : join(ipcDir, "agent.sock");

    writeFileSync(join(dataDir, "collector-service.host-token"), "stale-token\n");
    writeFileSync(join(dataDir, "collector-service.base-url"), "http://127.0.0.1:9999\n");

    const host = await startServiceHost({
      dataDir,
      port: 0,
      token: "ephemeral-in-memory-token",
      agentIpcPath: agentSock,
    });
    try {
      expect(host.isHealthy()).toBe(true);
      expect(host.port).toBeGreaterThan(0);
      expect(host.hostToken).toBe("ephemeral-in-memory-token");
      expect(existsSync(join(dataDir, "collector-service.host-token"))).toBe(false);
      expect(existsSync(join(dataDir, "collector-service.base-url"))).toBe(false);

      const ping = await fetch(`${host.baseUrl}/ping`);
      expect(ping.status).toBe(200);
      expect(await ping.json()).toEqual({ ok: true, pong: true });

      const healthBare = await fetch(`${host.baseUrl}/health`);
      expect(healthBare.status).toBe(401);

      const health = await fetch(`${host.baseUrl}/health`, {
        headers: { Authorization: `Bearer ${host.hostToken}` },
      });
      expect(health.status).toBe(200);

      // /api/shutdown is completely removed
      const shutdown = await fetch(`${host.baseUrl}/api/shutdown`, {
        method: "POST",
        headers: { Authorization: `Bearer ${host.hostToken}` },
      });
      expect(shutdown.status).toBe(404);

      if (process.platform !== "win32") {
        expect(statSync(agentSock).mode & 0o777).toBe(0o600);
      }

      // Public IPC serves /health and allowlisted RPC, but rejects internal UI methods.
      const ipcHealth = await ipcRequest(agentSock, "GET", "/health");
      expect(ipcHealth.status).toBe(200);
      expect(ipcHealth.json).toMatchObject({ ok: true, healthy: true });

      const internalAttempt = await ipcRequest(agentSock, "POST", "/api/rpc", {
        id: "1",
        method: "getDataDirectory",
      });
      expect(internalAttempt.status).toBe(200);
      expect(internalAttempt.json.error).toMatchObject({
        layer: "validation",
        code: "unknown_method",
      });

      const ready = formatServiceHostReadyLine(host);
      expect(ready.startsWith(SERVICE_HOST_READY_PREFIX)).toBe(true);
      expect(ready).not.toContain("ephemeral-in-memory-token");
    } finally {
      await host.close();
    }

    if (process.platform !== "win32") {
      expect(existsSync(agentSock)).toBe(false);
    }
  });
});
