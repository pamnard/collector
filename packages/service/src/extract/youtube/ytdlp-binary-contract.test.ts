/**
 * Contract tests against the real bundled yt-dlp binary (#317).
 * Requires `packages/service` build (ensure-host-ytdlp) — not mocked exec.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadHostToolchainPins } from "../../../../../scripts/lib/host-toolchain-pins.mjs";
import { resolveFfmpegBinary } from "../../host/node-cover.js";
import { YOUTUBE_SUB_LANGS } from "./fetch.js";
import { resolveYtdlpBinary } from "./resolve-ytdlp.js";

const packageRoot = join(
  fileURLToPath(new URL(".", import.meta.url)),
  "..",
  "..",
  "..",
);
const hostCli = join(packageRoot, "dist", "host", "cli.js");
const ytdlpExe = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
const ffmpegExe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
const bundledYtdlp = join(packageRoot, "dist", "host", "bin", ytdlpExe);
const bundledFfmpeg = join(packageRoot, "dist", "host", "bin", ffmpegExe);
const ensureYtdlpScript = join(packageRoot, "scripts", "ensure-host-ytdlp.mjs");
const ensureFfmpegScript = join(packageRoot, "scripts", "ensure-host-ffmpeg.mjs");

const previousArgv1 = process.argv[1];
const previousYtdlpEnv = process.env.COLLECTOR_YT_DLP;
const previousFfmpegEnv = process.env.COLLECTOR_FFMPEG;

beforeAll(() => {
  for (const [bin, script, label] of [
    [bundledYtdlp, ensureYtdlpScript, "ensure-host-ytdlp"],
    [bundledFfmpeg, ensureFfmpegScript, "ensure-host-ffmpeg"],
  ] as const) {
    if (!existsSync(bin)) {
      const ensure = spawnSync(process.execPath, [script], {
        cwd: packageRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (ensure.status !== 0) {
        throw new Error(`${label} failed: ${ensure.stderr || ensure.stdout}`);
      }
    }
    if (!existsSync(bin)) {
      throw new Error(`bundled binary missing after ${label}: ${bin}`);
    }
  }
  delete process.env.COLLECTOR_YT_DLP;
  delete process.env.COLLECTOR_FFMPEG;
  process.argv[1] = hostCli;
});

afterAll(() => {
  process.argv[1] = previousArgv1;
  if (previousYtdlpEnv === undefined) {
    delete process.env.COLLECTOR_YT_DLP;
  } else {
    process.env.COLLECTOR_YT_DLP = previousYtdlpEnv;
  }
  if (previousFfmpegEnv === undefined) {
    delete process.env.COLLECTOR_FFMPEG;
  } else {
    process.env.COLLECTOR_FFMPEG = previousFfmpegEnv;
  }
});

describe("bundled yt-dlp binary contract (#317)", () => {
  it("resolveYtdlpBinary and resolveFfmpegBinary point at dist/host/bin", () => {
    expect(resolveYtdlpBinary()).toBe(bundledYtdlp);
    expect(resolveFfmpegBinary()).toBe(bundledFfmpeg);
  });

  it("--version matches host-toolchain-pins.json", () => {
    const ytdlp = resolveYtdlpBinary();
    expect(ytdlp).not.toBeNull();
    const version = execFileSync(ytdlp!, ["--version"], {
      encoding: "utf8",
    }).trim();
    expect(version).toBe(loadHostToolchainPins().ytDlp.version);
  });

  it("--help documents production flags", () => {
    const ytdlp = resolveYtdlpBinary();
    expect(ytdlp).not.toBeNull();
    const help = execFileSync(ytdlp!, ["--help"], { encoding: "utf8" });
    for (const flag of [
      "--js-runtimes",
      "--ffmpeg-location",
      "--cookies-from-browser",
      "--write-subs",
      "--write-auto-subs",
      "--sub-langs",
    ]) {
      expect(help).toContain(flag);
    }
  });

  it("accepts production flag bundle without unrecognized arguments", () => {
    const ytdlp = resolveYtdlpBinary();
    expect(ytdlp).not.toBeNull();
    const ffmpeg = resolveFfmpegBinary();
    expect(ffmpeg).not.toBeNull();

    execFileSync(
      ytdlp!,
      [
        "--no-playlist",
        "--no-warnings",
        "--js-runtimes",
        `node:${process.execPath}`,
        "--cookies-from-browser",
        "chrome",
        "--ffmpeg-location",
        dirname(ffmpeg!),
        "--write-auto-subs",
        "--sub-langs",
        YOUTUBE_SUB_LANGS,
        "--help",
      ],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    );
  });

  it(
    "copies a local file:// media clip via generic extractor",
    () => {
      const ytdlp = resolveYtdlpBinary();
      const ffmpeg = resolveFfmpegBinary();
      expect(ytdlp).not.toBeNull();
      expect(ffmpeg).not.toBeNull();

      const mediaDir = mkdtempSync(join(tmpdir(), "collector-ytdlp-media-"));
      const mediaPath = join(mediaDir, "clip.mp4");
      const outTemplate = join(mediaDir, "downloaded.%(ext)s");
      const outPath = join(mediaDir, "downloaded.mp4");
      try {
        execFileSync(
          ffmpeg!,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=red:s=32x32:d=0.15",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-t",
            "0.15",
            mediaPath,
          ],
          { stdio: "ignore" },
        );
        execFileSync(
          ytdlp!,
          [
            "--no-playlist",
            "--no-warnings",
            "--enable-file-urls",
            "--js-runtimes",
            `node:${process.execPath}`,
            "--ffmpeg-location",
            dirname(ffmpeg!),
            "-o",
            outTemplate,
            `file://${mediaPath}`,
          ],
          { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
        );
        expect(existsSync(outPath)).toBe(true);
        expect(readFileSync(outPath).byteLength).toBeGreaterThan(100);
      } finally {
        rmSync(mediaDir, { recursive: true, force: true });
      }
    },
    90_000,
  );
});
