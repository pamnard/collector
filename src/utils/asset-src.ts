/**
 * Absolute disk paths go through host `/media/file` when the UI is dialed
 * to a real domain host.
 *
 * Do NOT treat every path starting with `/` as a web URL — on Linux absolute
 * filesystem paths look like `/home/...` and must use the media endpoint.
 *
 * Remote http(s) display assets are forbidden (#739). Only host `/media/file`
 * and `/media/derive` URLs (already localized) may be http(s).
 */

import { buildHostMediaFileUrl } from "@collector/shared";

export { buildHostMediaFileUrl } from "@collector/shared";

let runtimeHostMedia: { baseUrl: string; token: string } | null = null;

/** Set when host cutover succeeds (Tauri get_host_connection). */
export function setHostMediaCredentials(baseUrl: string, token: string): void {
  const trimmedBase = baseUrl.trim().replace(/\/+$/, "");
  const trimmedToken = token.trim();
  if (!trimmedBase || !trimmedToken) {
    throw new Error(
      "setHostMediaCredentials requires non-empty baseUrl and token",
    );
  }
  runtimeHostMedia = { baseUrl: trimmedBase, token: trimmedToken };
}

export function clearHostMediaCredentials(): void {
  runtimeHostMedia = null;
}

/** Active host dial credentials set at bootstrap. */
export function getHostMediaCredentials(): {
  baseUrl: string;
  token: string;
} | null {
  return runtimeHostMedia;
}

/** Host `/media/file` or `/media/derive` URLs only — caller already knows this is http(s). */
function isHostMediaUrl(pathOrUrl: string): boolean {
  const host = getHostMediaCredentials();
  if (!host) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(pathOrUrl);
  } catch {
    return false;
  }
  const base = new URL(host.baseUrl);
  if (parsed.origin !== base.origin) {
    return false;
  }
  return (
    parsed.pathname === "/media/file" ||
    parsed.pathname.endsWith("/media/file") ||
    parsed.pathname === "/media/derive" ||
    parsed.pathname.endsWith("/media/derive")
  );
}

export function toDisplayAssetSrc(pathOrUrl: string): string {
  if (
    pathOrUrl.startsWith("blob:") ||
    pathOrUrl.startsWith("data:") ||
    pathOrUrl.startsWith("/__dev/")
  ) {
    return pathOrUrl;
  }
  if (
    pathOrUrl.startsWith("http://") ||
    pathOrUrl.startsWith("https://")
  ) {
    return isHostMediaUrl(pathOrUrl) ? pathOrUrl : "";
  }
  const host = getHostMediaCredentials();
  if (host) {
    return buildHostMediaFileUrl(host.baseUrl, host.token, pathOrUrl);
  }
  return pathOrUrl;
}
