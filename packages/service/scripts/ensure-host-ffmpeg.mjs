/**
 * Ensure ffmpeg-static sits next to the local domain host (`dist/host/bin/`),
 * same layout as the packaged release (#267). Re-publishes when missing or
 * when the pinned version / binary size drifts from `host-toolchain-pins.json`.
 *
 * Pins: scripts/host-toolchain-pins.json
 * Cache: .cache/collector-node/ffmpeg-static-${arch}-v${VERSION}/
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  hostPlatformArch,
  loadHostToolchainPins,
} from "../../../scripts/lib/host-toolchain-pins.mjs";

const pins = loadHostToolchainPins();
const FFMPEG_STATIC_VERSION =
  process.env.COLLECTOR_FFMPEG_STATIC_VERSION ?? pins.ffmpegStatic.version;

const packageRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const repoRoot = join(packageRoot, "..", "..");
const destDir = join(packageRoot, "dist", "host", "bin");
const binName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";

function sha256Of(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function pinSidecarPath(binPath) {
  return `${binPath}.pin`;
}

function formatPinRecord(arch, version, size, sha256) {
  return `${arch}@${version}:${size}:${sha256}`;
}

function readValidPinSidecar(binPath, expectedPrefix) {
  const sidecar = pinSidecarPath(binPath);
  if (!existsSync(binPath) || !existsSync(sidecar)) {
    return null;
  }
  const raw = readFileSync(sidecar, "utf8").trim();
  if (!raw.startsWith(expectedPrefix)) {
    return null;
  }
  const rest = raw.slice(expectedPrefix.length);
  const sep = rest.indexOf(":");
  if (sep <= 0) {
    return null;
  }
  const recordedSize = Number(rest.slice(0, sep));
  const sha256 = rest.slice(sep + 1);
  if (!Number.isFinite(recordedSize) || recordedSize <= 0 || sha256.length !== 64) {
    return null;
  }
  if (statSync(binPath).size !== recordedSize) {
    return null;
  }
  return { size: recordedSize, sha256, raw };
}

function ensureCachedBinary(cacheRoot, cached, expectedPrefix) {
  const cachedMeta = readValidPinSidecar(cached, expectedPrefix);
  if (cachedMeta) {
    return cachedMeta;
  }

  if (!existsSync(cached) || statSync(cached).size === 0) {
    mkdirSync(cacheRoot, { recursive: true });
    writeFileSync(
      join(cacheRoot, "package.json"),
      JSON.stringify(
        {
          name: "collector-ffmpeg-static-fetch",
          private: true,
          dependencies: { "ffmpeg-static": FFMPEG_STATIC_VERSION },
        },
        null,
        2,
      ),
    );
    console.log(
      `[ensure-host-ffmpeg] npm install ffmpeg-static@${FFMPEG_STATIC_VERSION}`,
    );
    const install = spawnSync(
      "npm",
      ["install", "--ignore-scripts=false", "--no-package-lock"],
      { cwd: cacheRoot, stdio: "inherit", shell: process.platform === "win32" },
    );
    if (install.status !== 0) {
      throw new Error(
        `ensure-host-ffmpeg: npm install failed (status ${install.status})`,
      );
    }
    const requireFromCache = createRequire(join(cacheRoot, "package.json"));
    const resolved = requireFromCache("ffmpeg-static");
    if (typeof resolved !== "string" || !existsSync(resolved)) {
      throw new Error(
        `ensure-host-ffmpeg: ffmpeg-static did not resolve a binary at ${cacheRoot}`,
      );
    }
    copyFileSync(resolved, cached);
    chmodSync(cached, 0o755);
    rmSync(join(cacheRoot, "node_modules"), { recursive: true, force: true });
    for (const name of ["package.json", "package-lock.json"]) {
      const path = join(cacheRoot, name);
      if (existsSync(path)) unlinkSync(path);
    }
  }

  const size = statSync(cached).size;
  const sha256 = sha256Of(cached);
  const raw = formatPinRecord(
    expectedPrefix.slice(0, expectedPrefix.indexOf("@")),
    FFMPEG_STATIC_VERSION,
    size,
    sha256,
  );
  writeFileSync(pinSidecarPath(cached), `${raw}\n`);
  return { size, sha256, raw };
}

function main() {
  const arch = hostPlatformArch();
  const expectedPrefix = `${arch}@${FFMPEG_STATIC_VERSION}:`;
  const dest = join(destDir, binName);
  const destMeta = readValidPinSidecar(dest, expectedPrefix);
  if (destMeta) {
    console.log(`[ensure-host-ffmpeg] already present ${dest}`);
    return;
  }

  const cacheRoot = join(
    repoRoot,
    ".cache",
    "collector-node",
    `ffmpeg-static-${arch}-v${FFMPEG_STATIC_VERSION}`,
  );
  const cached = join(cacheRoot, binName);
  const cachedMeta = ensureCachedBinary(cacheRoot, cached, expectedPrefix);

  mkdirSync(destDir, { recursive: true });
  copyFileSync(cached, dest);
  chmodSync(dest, 0o755);
  if (statSync(dest).size !== cachedMeta.size) {
    throw new Error(`ensure-host-ffmpeg: size mismatch after copy to ${dest}`);
  }
  writeFileSync(pinSidecarPath(dest), `${cachedMeta.raw}\n`);
  console.log(`[ensure-host-ffmpeg] published ${dest}`);
}

main();
