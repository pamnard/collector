/**
 * CORS helpers for local UI → domain host (#551).
 * Reflect Origin when hostname is localhost, 127.0.0.1, or tauri.localhost
 * (Windows WebView2 uses http(s)://tauri.localhost).
 */

import type { IncomingMessage, ServerResponse } from "node:http";

const LOCAL_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "tauri.localhost",
]);

export function isLocalBrowserOrigin(origin: string | undefined): boolean {
  if (!origin) {
    return false;
  }
  try {
    const url = new URL(origin);
    return LOCAL_HOSTNAMES.has(url.hostname);
  } catch {
    return false;
  }
}

/** Headers to merge into HTTP responses when Origin is a local UI. */
export function corsHeadersForRequest(
  req: IncomingMessage,
): Record<string, string> {
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !isLocalBrowserOrigin(origin)) {
    return {};
  }
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "Authorization, Content-Type",
    "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

export function writeCorsPreflight(
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const headers = {
    ...corsHeadersForRequest(req),
    "content-length": "0",
  };
  res.writeHead(204, headers);
  res.end();
}
