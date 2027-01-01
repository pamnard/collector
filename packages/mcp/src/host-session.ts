/**
 * Long-lived MCP host session over the scoped local IPC channel (#826 / #1015).
 *
 * Dial is lazy by default so `tools/list` works while Collector is closed.
 * On transport disconnect before reaching a handler, re-dials the local IPC
 * endpoint once (e.g. after Collector restarts). Never leaks socket paths or ports.
 */

import {
  createCollectorHostServiceClient,
  type CollectorHostServiceClient,
} from "@collector/client";
import { createAgentIpcTransport } from "@collector/client/node";
import { isHostWireError } from "@collector/service/host-credentials";
import {
  type McpHostEndpoint,
  type ParsedMcpEndpointArgs,
  resolveMcpHostEndpoint,
} from "./endpoint.js";

const CONNECT_TIMEOUT_MS = 2_000;

export type McpHostSession = {
  getClient(): CollectorHostServiceClient;
  withReconnect<T>(
    fn: (client: CollectorHostServiceClient) => Promise<T>,
  ): Promise<T>;
};

export function isTransportReconnectError(error: unknown): boolean {
  return (
    isHostWireError(error) &&
    (error.code === "disconnected" || error.code === "not_connected")
  );
}

/**
 * True only when the connection could not be established before sending bytes.
 * Never retries `disconnected` so mutating calls cannot be duplicated.
 */
export function isSafeTransportReconnectError(error: unknown): boolean {
  return isHostWireError(error) && error.code === "not_connected";
}

/** Sanitized tool-facing error message with zero internal paths or ports. */
export function formatMcpError(error: unknown): string {
  if (isHostWireError(error)) {
    if (error.code === "not_connected" || error.code === "disconnected") {
      return "Collector is not running";
    }
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

async function dialClient(
  endpoint: McpHostEndpoint,
): Promise<CollectorHostServiceClient> {
  const transport = await createAgentIpcTransport({
    socketPath: endpoint.socketPath,
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
  });
  return createCollectorHostServiceClient(transport);
}

/** Session that never reconnects (tests / static client). */
export function createStaticMcpHostSession(
  client: CollectorHostServiceClient,
): McpHostSession {
  return {
    getClient: () => client,
    withReconnect: async (fn) => fn(client),
  };
}

/** Live session: lazy dial over local IPC with automatic reconnect on restart. */
export async function createMcpHostSession(
  endpointArgs: ParsedMcpEndpointArgs = {},
): Promise<McpHostSession> {
  let client: CollectorHostServiceClient | null = null;

  async function ensureDialed(): Promise<CollectorHostServiceClient> {
    if (client !== null) {
      return client;
    }
    const nextEndpoint = await resolveMcpHostEndpoint(endpointArgs);
    const nextClient = await dialClient(nextEndpoint);
    client = nextClient;
    return nextClient;
  }

  async function reconnect(): Promise<void> {
    const nextEndpoint = await resolveMcpHostEndpoint(endpointArgs);
    const nextClient = await dialClient(nextEndpoint);
    const previous = client;
    client = nextClient;
    if (previous !== null) {
      await previous.close();
    }
  }

  return {
    getClient: () => {
      if (client === null) {
        throw new Error("Collector is not running");
      }
      return client;
    },
    withReconnect: async (fn) => {
      const active = await ensureDialed();
      try {
        return await fn(active);
      } catch (error) {
        if (isSafeTransportReconnectError(error)) {
          await reconnect();
          if (client === null) {
            throw error;
          }
          return await fn(client);
        }
        if (isTransportReconnectError(error)) {
          try {
            await reconnect();
          } catch {
            // Keep the original error for the caller.
          }
          throw error;
        }
        throw error;
      }
    },
  };
}
