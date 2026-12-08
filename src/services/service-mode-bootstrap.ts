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

export async function bootstrapServiceModeCutover(): Promise<void> {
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
  const { service, session } = await createHttpUiCutover(baseUrl, token);
  setHostMediaCredentials(baseUrl, token);
  setCollectorService(service, session);
}
