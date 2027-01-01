/**
 * Collector service domain host (#151/#152/#155+/#237/#238/#551/#1015):
 * open index DB + private in-memory UI HTTP/WS + dedicated 0600 scoped agent IPC.
 *
 * UI surface: loopback HTTP + WS /api/events with ephemeral in-memory Bearer token.
 * Agent surface: local Unix socket (0600) / Named Pipe with allowlisted public RPC only.
 */

import { realpathSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Subscription } from "@collector/api";
import type { CollectorProfileLayout } from "@collector/shared";
import {
  deriveWsEventsUrl,
  resolveCollectorProfileLayout,
  selfContainedCollectorProfileLayout,
} from "@collector/shared";
import { vaultsRoot } from "@collector/core";
import { loadHostOsNative } from "./os-native.js";
import { closeDefaultSharpWorkerClient } from "./sharp-worker-client.js";
import { createServiceDomainRuntime } from "./domain-runtime.js";
import { isValidBearer } from "./http/bearer.js";
import { writeCorsPreflight } from "./http/cors.js";
import { createHostHttpEventsHub } from "./http/events-hub.js";
import {
  handleExportItemPdf,
  isExportItemPdfRequest,
} from "./http/export-item-pdf-handler.js";
import { runServiceHostHttpRequest } from "./http/host-request.js";
import {
  handleMediaDerive,
  isMediaDeriveRequest,
} from "./http/media-derive.js";
import {
  handleMediaFile,
  isMediaFileRequest,
} from "./http/media-handler.js";
import { handleHttpRpc, writeUnauthorized } from "./http/rpc-handler.js";
import { writeJson } from "./http/write-json.js";
import {
  cleanupAgentIpcServerEndpoint,
  ensureAgentIpcServerEndpoint,
  resolveAgentIpcPath,
  tightenAgentIpcSocketPermissions,
} from "./wire/agent-ipc-path.js";
import { generateServiceHostToken } from "./wire/auth.js";
import { createDomainWireRequestHandler } from "./wire/domain-dispatch.js";
import { SERVICE_HOST_EVENTS } from "./wire/framing.js";
import { createPublicAgentWireRequestHandler } from "./wire/public-agent-dispatch.js";

export const SERVICE_HOST_READY_PREFIX = "COLLECTOR_SERVICE_READY ";

/** Product default HTTP port for the local domain host. */
export const DEFAULT_SERVICE_HOST_PORT = 1421;

const LEGACY_HOST_FILES = [
  "collector-service.host-token",
  "collector-service.base-url",
];

/**
 * Resolve TCP listen port for the domain host.
 * Omitted → {@link DEFAULT_SERVICE_HOST_PORT}; explicit `0` → ephemeral OS port.
 */
export function resolveServiceHostListenPort(port?: number): number {
  return port ?? DEFAULT_SERVICE_HOST_PORT;
}

export interface ServiceHostOptions {
  /**
   * Vault files parent (`…/collector`). When `configDir` is omitted, uses the
   * self-contained layout (`{dataDir}/config` + `{dataDir}/collector.db`).
   */
  dataDir: string;
  /**
   * Settings directory (`…/collector` under appConfig in production).
   * Omit only for self-contained smoke profiles.
   */
  configDir?: string;
  /** Bind address (default 127.0.0.1). */
  host?: string;
  /**
   * TCP port. Default {@link DEFAULT_SERVICE_HOST_PORT} (1421).
   * Pass `0` for an ephemeral OS-assigned port (tests / smokes / Tauri).
   */
  port?: number;
  /**
   * Ephemeral UI session token supplied in memory by the parent supervisor.
   * When omitted (unit tests), a fresh random token is minted in memory.
   */
  token?: string;
  /**
   * Dedicated local IPC socket / Named Pipe for `collector-mcp` & `collector-cli`.
   * Defaults to {@link resolveAgentIpcPath}; pass `null` to disable in unit tests.
   */
  agentIpcPath?: string | null;
}

export interface ServiceHost {
  host: string;
  port: number;
  baseUrl: string;
  /** Browser WebSocket URL for push events (#551). */
  wsEventsUrl: string;
  /** In-memory UI Bearer token (never written to disk). */
  hostToken: string;
  /** Resolved profile layout used by this host. */
  layout: CollectorProfileLayout;
  /** Open + healthy index session. */
  isHealthy: () => boolean;
  close: () => Promise<void>;
}

function resolveHostLayout(options: ServiceHostOptions): CollectorProfileLayout {
  if (options.configDir !== undefined) {
    return resolveCollectorProfileLayout({
      dataDir: options.dataDir,
      configDir: options.configDir,
    });
  }
  return selfContainedCollectorProfileLayout(options.dataDir);
}

async function removeLegacyHostFiles(dataDir: string): Promise<void> {
  await Promise.all(
    LEGACY_HOST_FILES.map((filename) =>
      unlink(join(dataDir, filename)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") {
          throw error;
        }
      }),
    ),
  );
}

export async function startServiceHost(
  options: ServiceHostOptions,
): Promise<ServiceHost> {
  const listenHost = options.host ?? "127.0.0.1";
  const listenPort = resolveServiceHostListenPort(options.port);
  const layout = resolveHostLayout(options);

  await removeLegacyHostFiles(layout.dataDir);

  const runtime = createServiceDomainRuntime(layout);
  await runtime.open();
  await runtime.ensureInitialized();
  await runtime.vaults.ensureActiveVault();
  await runtime.syncPluginWake.notifyVaultReady();

  const healthPayload = () => {
    const healthy = runtime.isHealthy();
    return {
      ok: healthy,
      status: healthy ? ("healthy" as const) : ("unhealthy" as const),
      open: true,
      healthy,
    };
  };

  const domainDispatch = createDomainWireRequestHandler(runtime);

  const hostToken = options.token?.trim() || generateServiceHostToken();
  const eventsHub = createHostHttpEventsHub({ expectedToken: hostToken });

  const vaultsRootPath = vaultsRoot(layout.dataDir);
  let vaultsRootResolved: string | undefined;
  try {
    vaultsRootResolved = realpathSync(vaultsRootPath);
  } catch {
    vaultsRootResolved = undefined;
  }

  const agentIpcPath =
    options.agentIpcPath === null
      ? null
      : (options.agentIpcPath?.trim() || resolveAgentIpcPath());

  const publicAgentDispatch = createPublicAgentWireRequestHandler(runtime, {
    internalPaths: [
      layout.dataDir,
      layout.configDir,
      vaultsRootPath,
      ...(vaultsRootResolved ? [vaultsRootResolved] : []),
      ...(agentIpcPath ? [agentIpcPath] : []),
    ],
  });

  let closed = false;
  let stopSyncStatusBroadcast: Subscription | null = null;
  let stopDerivedCatchUpBroadcast: Subscription | null = null;
  let stopAppSettingsBroadcast: Subscription | null = null;
  let stopPresentationChangedBroadcast: Subscription | null = null;
  let stopJobPermanentFailureBroadcast: Subscription | null = null;

  const uiServer: Server = createServer((req, res) => {
    runServiceHostHttpRequest(req, res, async () => {
      const url = new URL(req.url ?? "/", `http://${listenHost}`);

      if (req.method === "OPTIONS") {
        writeCorsPreflight(req, res);
        return;
      }

      if (req.method === "GET" && url.pathname === "/ping") {
        writeJson(req, res, 200, { ok: true, pong: true });
        return;
      }

      if (req.method === "GET" && url.pathname === "/health") {
        if (!isValidBearer(req, hostToken)) {
          writeUnauthorized(req, res);
          return;
        }
        const body = healthPayload();
        writeJson(req, res, body.healthy ? 200 : 503, body);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/rpc") {
        if (!isValidBearer(req, hostToken)) {
          writeUnauthorized(req, res);
          return;
        }
        await handleHttpRpc(req, res, domainDispatch);
        return;
      }

      if (isMediaFileRequest(req.method, url.pathname)) {
        await handleMediaFile(req, res, url, {
          expectedToken: hostToken,
          vaultsRootPath,
          ...(vaultsRootResolved === undefined
            ? {}
            : { vaultsRootResolved }),
        });
        return;
      }

      if (isMediaDeriveRequest(req.method, url.pathname)) {
        await handleMediaDerive(req, res, url, {
          expectedToken: hostToken,
          vaultsRootPath,
          dataDir: layout.dataDir,
          ...(vaultsRootResolved === undefined
            ? {}
            : { vaultsRootResolved }),
        });
        return;
      }

      if (isExportItemPdfRequest(req.method, url.pathname)) {
        await handleExportItemPdf(req, res, url, {
          expectedToken: hostToken,
        });
        return;
      }

      writeJson(req, res, 404, { ok: false, error: "not_found" });
    });
  });

  eventsHub.attach(uiServer);

  await new Promise<void>((resolve, reject) => {
    uiServer.once("error", reject);
    uiServer.listen(listenPort, listenHost, () => resolve());
  });

  const address = uiServer.address();
  if (!address || typeof address === "string") {
    uiServer.close();
    throw new Error("service host failed to bind a TCP port");
  }

  let agentServer: Server | null = null;
  if (agentIpcPath !== null) {
    await ensureAgentIpcServerEndpoint(agentIpcPath);
    agentServer = createServer((req, res) => {
      runServiceHostHttpRequest(req, res, async () => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (req.method === "GET" && url.pathname === "/health") {
          const body = healthPayload();
          writeJson(req, res, body.healthy ? 200 : 503, body);
          return;
        }
        if (req.method === "POST" && url.pathname === "/api/rpc") {
          await handleHttpRpc(req, res, publicAgentDispatch);
          return;
        }
        writeJson(req, res, 404, { ok: false, error: "not_found" });
      });
    });

    if (process.platform === "win32") {
      const native = loadHostOsNative();
      agentServer.on("connection", (socket) => {
        const fd = (socket as unknown as { _handle?: { fd?: number } })._handle?.fd;
        if (typeof fd !== "number" || !native.isPipeClientSameUser(fd)) {
          socket.destroy();
        }
      });
    }

    try {
      await new Promise<void>((resolve, reject) => {
        agentServer!.once("error", reject);
        agentServer!.listen(agentIpcPath, () => resolve());
      });
      tightenAgentIpcSocketPermissions(agentIpcPath);
    } catch (error) {
      agentServer.close();
      uiServer.close();
      await eventsHub.close();
      await runtime.close();
      throw error;
    }
  }

  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    stopSyncStatusBroadcast?.unsubscribe();
    stopSyncStatusBroadcast = null;
    stopDerivedCatchUpBroadcast?.unsubscribe();
    stopDerivedCatchUpBroadcast = null;
    stopAppSettingsBroadcast?.unsubscribe();
    stopAppSettingsBroadcast = null;
    stopPresentationChangedBroadcast?.unsubscribe();
    stopPresentationChangedBroadcast = null;
    stopJobPermanentFailureBroadcast?.unsubscribe();
    stopJobPermanentFailureBroadcast = null;

    if (agentServer) {
      agentServer.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        agentServer!.close((err) => (err ? reject(err) : resolve()));
      });
      if (agentIpcPath !== null) {
        cleanupAgentIpcServerEndpoint(agentIpcPath);
      }
    }

    await eventsHub.close();
    uiServer.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      uiServer.close((err) => (err ? reject(err) : resolve()));
    });
    await runtime.close();
    await closeDefaultSharpWorkerClient();
  };

  const baseUrl = `http://${listenHost}:${address.port}`;
  const wsEventsUrl = deriveWsEventsUrl(baseUrl);

  const broadcastEvent = (event: string, payload: unknown): void => {
    eventsHub.broadcastEvent(event, payload);
  };

  stopSyncStatusBroadcast = runtime.vaultIndexSyncStatus.subscribe((status) => {
    broadcastEvent(SERVICE_HOST_EVENTS.vaultIndexSyncStatus, status);
  });
  stopDerivedCatchUpBroadcast = runtime.derivedCatchUpStatus.subscribe(
    (status) => {
      broadcastEvent(SERVICE_HOST_EVENTS.derivedCatchUpStatus, status);
    },
  );
  stopAppSettingsBroadcast = runtime.appSettings.subscribeAppSettings(
    (settings) => {
      broadcastEvent(SERVICE_HOST_EVENTS.appSettings, settings);
    },
  );
  stopPresentationChangedBroadcast = runtime.vaultPresentationChanged.subscribe(
    (payload) => {
      broadcastEvent(SERVICE_HOST_EVENTS.vaultPresentationChanged, payload);
    },
  );
  stopJobPermanentFailureBroadcast = runtime.jobPermanentFailure.subscribe(
    (payload) => {
      broadcastEvent(SERVICE_HOST_EVENTS.jobPermanentFailure, payload);
    },
  );

  return {
    host: listenHost,
    port: address.port,
    baseUrl,
    wsEventsUrl,
    hostToken,
    layout,
    isHealthy: () => runtime.isHealthy(),
    close,
  };
}

/** Print one READY line for Tauri supervisor (never includes tokens). */
export function formatServiceHostReadyLine(host: ServiceHost): string {
  return `${SERVICE_HOST_READY_PREFIX}${JSON.stringify({
    host: host.host,
    port: host.port,
    baseUrl: host.baseUrl,
    wsEventsUrl: host.wsEventsUrl,
    dataDir: host.layout.dataDir,
    configDir: host.layout.configDir,
    indexDbPath: host.layout.indexDbPath,
    jobsDbPath: host.layout.jobsDbPath,
  })}`;
}
