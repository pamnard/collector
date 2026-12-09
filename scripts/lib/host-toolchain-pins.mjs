/**
 * Shared reader for scripts/host-toolchain-pins.json.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pinsPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "host-toolchain-pins.json",
);

/** @returns {typeof import("../host-toolchain-pins.json")} */
export function loadHostToolchainPins() {
  return JSON.parse(readFileSync(pinsPath, "utf8"));
}

/** npm/yt-dlp asset key: linux-x64, darwin-arm64, win-x64, … */
export function hostPlatformArch() {
  const platform = process.platform;
  const arch = process.arch;
  if (platform === "win32" && arch === "arm64") return "win-arm64";
  if (platform === "win32") return "win-x64";
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "darwin") return "darwin-x64";
  if (platform === "linux" && arch === "arm64") return "linux-arm64";
  if (platform === "linux") return "linux-x64";
  throw new Error(`unsupported host platform ${platform}/${arch}`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * yt-dlp release tags are calendar versions: YYYY.MM.DD
 * @param {string} version
 * @returns {Date}
 */
export function parseYtDlpVersionDate(version) {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(String(version).trim());
  if (!m) {
    throw new Error(`yt-dlp version must be YYYY.MM.DD, got ${version}`);
  }
  return new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])),
  );
}

/**
 * Evaluate yt-dlp pin age against `pins.ytDlp.maxAgeDays`.
 * @param {typeof import("../host-toolchain-pins.json")} pins
 * @param {number} [nowMs]
 */
export function evaluateYtDlpPinFreshness(pins, nowMs = Date.now()) {
  const pinned = pins.ytDlp.version;
  const pinnedDate = parseYtDlpVersionDate(pinned);
  const ageDays = Math.floor((nowMs - pinnedDate.getTime()) / DAY_MS);
  return {
    pinned,
    pinnedDate,
    ageDays,
    maxAgeDays: pins.ytDlp.maxAgeDays,
    fresh: ageDays <= pins.ytDlp.maxAgeDays,
  };
}
