/**
 * Resolve bundled yt-dlp for YouTube extract (#317).
 * Product path: host `bin/yt-dlp` next to cli.js (release + local dist host).
 * COLLECTOR_YT_DLP is tests/debug only.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { bundledHostAssetCandidates } from "../../host/node-cover.js";

/**
 * Resolve yt-dlp binary: COLLECTOR_YT_DLP → host bin/.
 * Returns null when neither exists (extract must fail explicitly).
 */
export function resolveYtdlpBinary(): string | null {
  const fromEnv = process.env.COLLECTOR_YT_DLP?.trim();
  if (fromEnv) {
    return existsSync(fromEnv) ? fromEnv : null;
  }

  const exe = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  for (const candidate of bundledHostAssetCandidates(join("bin", exe))) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}
