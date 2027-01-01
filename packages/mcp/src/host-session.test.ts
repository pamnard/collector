/**
 * MCP host session over scoped local IPC (#826 / #1015).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostWireError } from "@collector/service/host-credentials";
import type { CollectorHostServiceClient } from "@collector/client";

const createAgentIpcTransport = vi.fn();
const createCollectorHostServiceClient = vi.fn();
const resolveMcpHostEndpoint = vi.fn();

vi.mock("@collector/client", () => ({
  createCollectorHostServiceClient: (...args: unknown[]) =>
    createCollectorHostServiceClient(...args),
}));

vi.mock("@collector/client/node", () => ({
  createAgentIpcTransport: (...args: unknown[]) =>
    createAgentIpcTransport(...args),
}));

vi.mock("./endpoint.js", async () => {
  const actual = await vi.importActual<typeof import("./endpoint.js")>(
    "./endpoint.js",
  );
  return {
    ...actual,
    resolveMcpHostEndpoint: (...args: unknown[]) =>
      resolveMcpHostEndpoint(...args),
  };
});

import {
  createMcpHostSession,
  createStaticMcpHostSession,
  formatMcpError,
  isSafeTransportReconnectError,
} from "./host-session.js";

function disconnected(message = "Collector is not running") {
  return new HostWireError({
    layer: "transport",
    code: "not_connected",
    message,
  });
}

function mockClient(overrides: Partial<CollectorHostServiceClient> = {}) {
  return {
    health: vi.fn(),
    close: vi.fn(async () => undefined),
    items: {},
    ...overrides,
  } as unknown as CollectorHostServiceClient;
}

describe("McpHostSession (#826 / #1015)", () => {
  beforeEach(() => {
    createAgentIpcTransport.mockReset();
    createCollectorHostServiceClient.mockReset();
    resolveMcpHostEndpoint.mockReset();
  });

  it("withReconnect re-dials local IPC once on not_connected", async () => {
    resolveMcpHostEndpoint.mockResolvedValue({ socketPath: "/tmp/test-agent.sock" });

    const stale = mockClient({
      health: vi.fn().mockRejectedValue(disconnected()),
    });
    const fresh = mockClient({
      health: vi.fn().mockResolvedValue({ ok: true, healthy: true }),
    });

    createAgentIpcTransport
      .mockResolvedValueOnce({ close: vi.fn() })
      .mockResolvedValueOnce({ close: vi.fn() });
    createCollectorHostServiceClient
      .mockReturnValueOnce(stale)
      .mockReturnValueOnce(fresh);

    const session = await createMcpHostSession({});
    const result = await session.withReconnect((client) => client.health());
    expect(result).toEqual({ ok: true, healthy: true });
    expect(stale.health).toHaveBeenCalledTimes(1);
    expect(fresh.health).toHaveBeenCalledTimes(1);
    expect(resolveMcpHostEndpoint).toHaveBeenCalledTimes(2);
    expect(stale.close).toHaveBeenCalled();
  });

  it("isSafeTransportReconnectError only retries pre-connect not_connected, never disconnected", () => {
    expect(isSafeTransportReconnectError(disconnected())).toBe(true);
    expect(
      isSafeTransportReconnectError(
        new HostWireError({
          layer: "transport",
          code: "disconnected",
          message: "Collector is not running",
        }),
      ),
    ).toBe(false);
    expect(
      isSafeTransportReconnectError(
        new HostWireError({
          layer: "transport",
          code: "disconnected",
          message: "RPC HTTP 500",
        }),
      ),
    ).toBe(false);
  });

  it("formatMcpError hides socket paths and ports on disconnect", () => {
    expect(formatMcpError(disconnected("connect ECONNREFUSED /tmp/secret.sock"))).toBe(
      "Collector is not running",
    );
  });

  it("createStaticMcpHostSession delegates directly", async () => {
    const client = mockClient({
      health: vi.fn().mockResolvedValue({ ok: true }),
    });
    const session = createStaticMcpHostSession(client);
    await expect(session.withReconnect((c) => c.health())).resolves.toEqual({
      ok: true,
    });
  });
});
