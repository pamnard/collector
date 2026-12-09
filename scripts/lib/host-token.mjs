/**
 * Host token & base-url filename/path helpers for scripts (#550 cleanup D).
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

function loadHostEntryExport(key, fallback) {
  try {
    const host = require(join(ROOT, "packages/service/dist/host-entry.js"));
    if (typeof host[key] === "string" && host[key].length > 0) {
      return host[key];
    }
  } catch {
    // Keep in sync with packages/service/src/host/wire/{auth,base-url}.ts
  }
  return fallback;
}

export const SERVICE_HOST_TOKEN_FILENAME = loadHostEntryExport(
  "SERVICE_HOST_TOKEN_FILENAME",
  "collector-service.host-token",
);

export const SERVICE_HOST_BASE_URL_FILENAME = loadHostEntryExport(
  "SERVICE_HOST_BASE_URL_FILENAME",
  "collector-service.base-url",
);

export function hostTokenPath(dataDir) {
  return join(dataDir, SERVICE_HOST_TOKEN_FILENAME);
}

export function hostBaseUrlPath(dataDir) {
  return join(dataDir, SERVICE_HOST_BASE_URL_FILENAME);
}

/**
 * @param {string} dataDir
 * @returns {{ baseUrl: string, token: string } | null}
 */
export function readHostDialFromDataDir(dataDir) {
  const tokenFile = hostTokenPath(dataDir);
  const baseUrlFile = hostBaseUrlPath(dataDir);
  if (!existsSync(tokenFile) || !existsSync(baseUrlFile)) {
    return null;
  }
  const token = readFileSync(tokenFile, "utf8").trim();
  const baseUrl = readFileSync(baseUrlFile, "utf8").trim();
  if (!token || !baseUrl) {
    return null;
  }
  return { baseUrl, token };
}
