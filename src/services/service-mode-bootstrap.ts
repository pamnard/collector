/**
 * Tauri desktop bootstrap: dial the supervised Node domain host.
 *
 * Outside Tauri the product UI must not start (no DevMock product path).
 */

import { invoke, isTauri } from "@tauri-apps/api/core";
import { createHttpUiCutover } from "./http-adapter";
import { setCollectorService } from "./collector-client";
import { setHostMediaCredentials } from "../utils/asset-src";

export type HostConnectionPayload = {
  baseUrl: string;
  token: string;
  wsEventsUrl: string;
  dataDir: string;
  configDir: string;
};

declare global {
  interface Window {
    /** Injected by scripts/dashboard-perf-smoke.mjs (Playwright addInitScript). */
    __COLLECTOR_PERF_SMOKE_HOST__?: {
      baseUrl?: string;
      token?: string;
    };
  }
}

type HttpHostDial = Pick<HostConnectionPayload, "baseUrl" | "token">;

function readPerfSmokeHostConnection(): HttpHostDial | null {
  if (typeof window === "undefined") {
    return null;
  }
  const raw = window.__COLLECTOR_PERF_SMOKE_HOST__;
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const baseUrl = typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : "";
  const token = typeof raw.token === "string" ? raw.token.trim() : "";
  if (!baseUrl || !token) {
    return null;
  }
  return { baseUrl, token };
}

async function installHttpHostCutover(
  connection: HttpHostDial,
): Promise<void> {
  const baseUrl = connection.baseUrl.trim();
  const token = connection.token.trim();
  if (!baseUrl || !token) {
    throw new Error(
      "host cutover requires non-empty baseUrl and token",
    );
  }
  const { service, session } = await createHttpUiCutover(baseUrl, token);
  setHostMediaCredentials(baseUrl, token);
  setCollectorService(service, session);
}

export async function bootstrapServiceModeCutover(): Promise<void> {
  const perfSmoke = readPerfSmokeHostConnection();
  if (perfSmoke) {
    await installHttpHostCutover(perfSmoke);
    return;
  }

  if (!isTauri()) {
    throw new Error(
      "Collector UI requires the desktop shell (Tauri). Open the installed Collector app.",
    );
  }

  const connection = await invoke<HostConnectionPayload>("get_host_connection");
  const baseUrl = connection.baseUrl.trim();
  const token = connection.token.trim();
  if (!baseUrl || !token) {
    throw new Error(
      "get_host_connection returned empty baseUrl/token from the desktop shell",
    );
  }
  await installHttpHostCutover(connection);
}
