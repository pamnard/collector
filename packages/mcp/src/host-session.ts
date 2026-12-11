/**
 * Long-lived MCP host session (#826).
 *
 * With --data-dir only (no pinned token/base-url), dial is lazy so tools/list
 * works while Collector is closed. On auth_failed or transport disconnect,
 * re-read published base-url/token files and retry once (--port 0 remints).
 */

import {
  createCollectorHostServiceClient,
  createHttpHostTransport,
  type CollectorHostServiceClient,
} from "@collector/client";
import {
  defaultServiceHostTokenPath,
  isHostWireError,
  SERVICE_HOST_TOKEN_ENV,
} from "@collector/service/host-credentials";
import {
  type McpHostEndpoint,
  type ParsedMcpEndpointArgs,
  resolveMcpHostEndpoint,
} from "./endpoint.js";

const CONNECT_TIMEOUT_MS = 2_000;

export type McpHostSession = {
  getClient(): CollectorHostServiceClient;
  canRefreshFromDataDir: boolean;
  endpointArgs: ParsedMcpEndpointArgs;
  getEndpoint(): McpHostEndpoint;
  refreshFromDataDir(): Promise<void>;
  withAuthRetry<T>(
    fn: (client: CollectorHostServiceClient) => Promise<T>,
  ): Promise<T>;
};

export type CreateMcpHostSessionOptions = {
  /** Defer HTTP dial until the first tool call (data-dir discovery mode). */
  lazy?: boolean;
};

export function isAuthFailedError(error: unknown): boolean {
  return isHostWireError(error) && error.code === "auth_failed";
}

export function isTransportReconnectError(error: unknown): boolean {
  return (
    isHostWireError(error) &&
    (error.code === "disconnected" || error.code === "not_connected")
  );
}

/**
 * True when the request likely never reached a handler (safe to retry once).
 * HTTP status in the message means the host may already have applied a mutation.
 */
export function isSafeTransportReconnectError(error: unknown): boolean {
  if (!isHostWireError(error)) {
    return false;
  }
  if (error.code === "not_connected") {
    return true;
  }
  if (error.code !== "disconnected") {
    return false;
  }
  return !/\bHTTP\s+\d{3}\b/i.test(error.message);
}

function shouldRefreshAndRetry(
  error: unknown,
  canRefresh: boolean,
): boolean {
  return (
    canRefresh &&
    (isAuthFailedError(error) || isSafeTransportReconnectError(error))
  );
}

function shouldRefreshWithoutRetry(
  error: unknown,
  canRefresh: boolean,
): boolean {
  return (
    canRefresh &&
    isTransportReconnectError(error) &&
    !isSafeTransportReconnectError(error)
  );
}

/** Loud tool-facing message after auth still fails (optionally post-refresh). */
export function formatMcpAuthFailure(
  error: unknown,
  session: Pick<
    McpHostSession,
    "canRefreshFromDataDir" | "endpointArgs" | "getEndpoint"
  >,
): string {
  const base = error instanceof Error ? error.message : String(error);
  const layerCode = isHostWireError(error)
    ? ` [${error.layer}/${error.code}]`
    : "";
  const dataDir = session.endpointArgs.dataDir?.trim();
  if (session.canRefreshFromDataDir && dataDir) {
    const tokenPath = defaultServiceHostTokenPath(dataDir);
    let lastBase = "unknown";
    try {
      lastBase = session.getEndpoint().baseUrl;
    } catch {
      // Not dialed yet (or dial failed before endpoint was stored).
    }
    return (
      `${base}${layerCode}. ` +
      `Re-read host credentials from data-dir still failed ` +
      `(${tokenPath}; last baseUrl ${lastBase}). ` +
      `Confirm the domain host is running and wrote a fresh token file.`
    );
  }
  if (session.endpointArgs.token !== undefined) {
    return (
      `${base}${layerCode}. ` +
      `Pinned --token / ${SERVICE_HOST_TOKEN_ENV} was used; ` +
      `MCP does not re-read the data-dir token file. ` +
      `Pass a current token or use --data-dir only.`
    );
  }
  return `${base}${layerCode}`;
}

async function dialClient(
  endpoint: McpHostEndpoint,
): Promise<CollectorHostServiceClient> {
  const httpTransport = await createHttpHostTransport({
    baseUrl: endpoint.baseUrl,
    token: endpoint.token,
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
    enableEvents: false,
  });
  return createCollectorHostServiceClient(httpTransport);
}

/** Session that never refreshes (tests / pinned static client). */
export function createStaticMcpHostSession(
  client: CollectorHostServiceClient,
  endpoint: McpHostEndpoint = {
    baseUrl: "http://127.0.0.1:0",
    token: "static",
  },
): McpHostSession {
  const endpointArgs: ParsedMcpEndpointArgs = {
    baseUrl: endpoint.baseUrl,
    token: endpoint.token,
    ...(endpoint.dataDir === undefined ? {} : { dataDir: endpoint.dataDir }),
  };
  return {
    getClient: () => client,
    canRefreshFromDataDir: false,
    endpointArgs,
    getEndpoint: () => endpoint,
    refreshFromDataDir: async () => {
      throw new Error("MCP host session cannot refresh: credentials are pinned");
    },
    withAuthRetry: async (fn) => fn(client),
  };
}

function isDataDirOnly(endpointArgs: ParsedMcpEndpointArgs): boolean {
  return (
    endpointArgs.token === undefined &&
    endpointArgs.baseUrl === undefined &&
    endpointArgs.dataDir !== undefined &&
    endpointArgs.dataDir.trim() !== ""
  );
}

/** Live session: dial once (or lazily), optionally refresh from data-dir. */
export async function createMcpHostSession(
  endpointArgs: ParsedMcpEndpointArgs,
  options: CreateMcpHostSessionOptions = {},
): Promise<McpHostSession> {
  const canRefreshFromDataDir =
    endpointArgs.token === undefined &&
    endpointArgs.dataDir !== undefined &&
    endpointArgs.dataDir.trim() !== "";

  const lazy = options.lazy === true || isDataDirOnly(endpointArgs);

  let endpoint: McpHostEndpoint | null = null;
  let client: CollectorHostServiceClient | null = null;

  async function ensureDialed(): Promise<CollectorHostServiceClient> {
    if (client !== null) {
      return client;
    }
    const nextEndpoint = await resolveMcpHostEndpoint(endpointArgs);
    const nextClient = await dialClient(nextEndpoint);
    endpoint = nextEndpoint;
    client = nextClient;
    return nextClient;
  }

  const session: McpHostSession = {
    getClient: () => {
      if (client === null) {
        throw new Error("MCP host session is not connected yet");
      }
      return client;
    },
    canRefreshFromDataDir,
    endpointArgs,
    getEndpoint: () => {
      if (endpoint === null) {
        throw new Error("MCP host session is not connected yet");
      }
      return endpoint;
    },
    refreshFromDataDir: async () => {
      if (!canRefreshFromDataDir) {
        throw new Error(
          "MCP host session cannot refresh: credentials are pinned (--token / env)",
        );
      }
      // Data-dir discovery: always re-read published files (ignore stale env).
      // Explicit --base-url / --token stay pinned across refresh.
      const nextEndpoint = await resolveMcpHostEndpoint(
        endpointArgs.baseUrl === undefined && endpointArgs.token === undefined
          ? { dataDir: endpointArgs.dataDir }
          : endpointArgs,
      );
      const nextClient = await dialClient(nextEndpoint);
      const previous = client;
      client = nextClient;
      endpoint = nextEndpoint;
      if (previous !== null) {
        await previous.close();
      }
    },
    withAuthRetry: async (fn) => {
      const active = await ensureDialed();
      try {
        return await fn(active);
      } catch (error) {
        if (shouldRefreshAndRetry(error, canRefreshFromDataDir)) {
          await session.refreshFromDataDir();
          if (client === null) {
            throw error;
          }
          return await fn(client);
        }
        if (shouldRefreshWithoutRetry(error, canRefreshFromDataDir)) {
          // Refresh for the next call, but do not replay mutating tools.
          try {
            await session.refreshFromDataDir();
          } catch {
            // Prefer the original transport error for the tool result.
          }
          throw error;
        }
        throw error;
      }
    },
  };

  if (!lazy) {
    await ensureDialed();
  }

  return session;
}
