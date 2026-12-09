/**
 * Ensure yt-dlp sits next to the local domain host (`dist/host/bin/`), same
 * layout as the packaged release (#317). Downloads a pinned standalone binary
 * when missing or when the on-disk SHA-256 no longer matches the manifest.
 *
 * Pins: scripts/host-toolchain-pins.json
 * Cache: .cache/collector-node/yt-dlp-${platformArch}-v${VERSION}/
 */

import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  hostPlatformArch,
  loadHostToolchainPins,
} from "../../../scripts/lib/host-toolchain-pins.mjs";

const pins = loadHostToolchainPins();
const YT_DLP_VERSION =
  process.env.COLLECTOR_YT_DLP_VERSION ?? pins.ytDlp.version;
const YT_DLP_SHA256 = pins.ytDlp.sha256;

const packageRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const repoRoot = join(packageRoot, "..", "..");
const destDir = join(packageRoot, "dist", "host", "bin");

function platformAsset(arch) {
  switch (arch) {
    case "linux-x64":
      return { asset: "yt-dlp_linux", binName: "yt-dlp" };
    case "linux-arm64":
      return { asset: "yt-dlp_linux_aarch64", binName: "yt-dlp" };
    case "darwin-x64":
    case "darwin-arm64":
      return { asset: "yt-dlp_macos", binName: "yt-dlp" };
    case "win-x64":
    case "win-arm64":
      return { asset: "yt-dlp.exe", binName: "yt-dlp.exe" };
    default:
      throw new Error(`ensure-host-ytdlp: no asset for ${arch}`);
  }
}

function shaSidecarPath(binPath) {
  return `${binPath}.sha256`;
}

function writeShaSidecar(binPath, size, hash) {
  writeFileSync(shaSidecarPath(binPath), `${size}:${hash}\n`);
}

function sha256Of(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function matchesExpectedSha(binPath, expected) {
  if (!existsSync(binPath)) {
    return false;
  }
  const actualSize = statSync(binPath).size;
  const side = shaSidecarPath(binPath);
  if (existsSync(side)) {
    const [sizePart, hashPart] = readFileSync(side, "utf8").trim().split(":");
    if (Number(sizePart) === actualSize && hashPart === expected) {
      return true;
    }
  }
  const actual = sha256Of(binPath);
  if (actual === expected) {
    writeShaSidecar(binPath, actualSize, actual);
    return true;
  }
  return false;
}

function assertSha256(path, expected) {
  const actual = sha256Of(path);
  if (actual !== expected) {
    throw new Error(
      `ensure-host-ytdlp: sha256 mismatch for ${path}: got ${actual}, expected ${expected}`,
    );
  }
  writeShaSidecar(path, statSync(path).size, actual);
}

async function download(url, dest) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || response.body === null) {
    throw new Error(
      `ensure-host-ytdlp: download failed ${response.status} ${url}`,
    );
  }
  mkdirSync(dirname(dest), { recursive: true });
  const partial = `${dest}.partial`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    renameSync(partial, dest);
  } catch (error) {
    if (existsSync(partial)) {
      unlinkSync(partial);
    }
    throw error;
  }
}

async function main() {
  const arch = hostPlatformArch();
  const { asset, binName } = platformAsset(arch);
  const expectedSha = YT_DLP_SHA256[asset];
  if (!expectedSha) {
    throw new Error(`ensure-host-ytdlp: no sha256 pin for asset ${asset}`);
  }

  const dest = join(destDir, binName);
  if (matchesExpectedSha(dest, expectedSha)) {
    console.log(`[ensure-host-ytdlp] already present ${dest}`);
    return;
  }

  const cacheRoot = join(
    repoRoot,
    ".cache",
    "collector-node",
    `yt-dlp-${arch}-v${YT_DLP_VERSION}`,
  );
  const cached = join(cacheRoot, binName);
  if (!matchesExpectedSha(cached, expectedSha)) {
    if (existsSync(cached)) {
      unlinkSync(cached);
    }
    const url = `https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/${asset}`;
    console.log(`[ensure-host-ytdlp] download ${url}`);
    await download(url, cached);
    chmodSync(cached, 0o755);
  }
  assertSha256(cached, expectedSha);

  mkdirSync(destDir, { recursive: true });
  copyFileSync(cached, dest);
  chmodSync(dest, 0o755);
  assertSha256(dest, expectedSha);
  console.log(`[ensure-host-ytdlp] published ${dest}`);
}

await main();
