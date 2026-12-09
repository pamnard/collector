#!/usr/bin/env node
/**
 * Live upstream contracts: pinned yt-dlp vs GitHub latest, bundled yt-dlp probe,
 * and one metadata fetch per social extractor (real network).
 *
 * Skip offline: COLLECTOR_SKIP_LIVE_CONTRACTS=1
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import {
  evaluateYtDlpPinFreshness,
  loadHostToolchainPins,
  parseYtDlpVersionDate,
} from "./lib/host-toolchain-pins.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const YT_DLP_PROBE_TIMEOUT_MS = 45_000;
const FETCH_TIMEOUT_MS = 20_000;

/** Stable public targets (fixed URLs / ids for contract drift). */
const TARGETS = {
  youtubeVideoId: "jNQXAC9IVRw",
  instagram: "https://www.instagram.com/p/ZTkkC21GfMw/",
  pinterest: "https://www.pinterest.com/pin/2282832581478184/",
  twitter: "https://x.com/jack/status/20",
  reddit:
    "https://www.reddit.com/r/test/comments/lb7sq3/the_ethiopian_calendar_is_75_years_behind_the/",
};

let hardFailed = false;

function fail(message) {
  console.error(`FAIL: ${message}`);
  hardFailed = true;
}

function warn(message) {
  console.warn(`WARN: ${message}`);
}

function step(label) {
  console.log(`\n==> ${label}`);
}

/** @param {Date} a @param {Date} b @returns {number} */
function cmpYtDlpDates(a, b) {
  return a.getTime() - b.getTime();
}

async function fetchLatestYtDlpReleaseTag() {
  const response = await fetch(
    "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest",
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "collector-live-contracts",
      },
    },
  );
  if (!response.ok) {
    throw new Error(
      `GitHub releases API returned ${response.status} for yt-dlp/yt-dlp`,
    );
  }
  const body = await response.json();
  const tagName = body?.tag_name;
  if (typeof tagName !== "string" || tagName.length === 0) {
    throw new Error("GitHub latest release missing tag_name");
  }
  return tagName.replace(/^v/i, "");
}

function assertYtDlpPinFreshness(pins) {
  const status = evaluateYtDlpPinFreshness(pins);
  if (!status.fresh) {
    fail(
      `yt-dlp pin ${status.pinned} is ${status.ageDays} days old (max ${status.maxAgeDays}); update scripts/host-toolchain-pins.json`,
    );
  }
  return { pinned: status.pinned, pinnedDate: status.pinnedDate };
}

async function assertYtDlpNotBehindLatest(pinned, pinnedDate) {
  const latest = await fetchLatestYtDlpReleaseTag();
  const latestDate = parseYtDlpVersionDate(latest);
  if (cmpYtDlpDates(pinnedDate, latestDate) < 0) {
    fail(
      `yt-dlp pin ${pinned} is older than latest stable ${latest}; bump pin and sha256 in host-toolchain-pins.json`,
    );
    return;
  }
  console.log(`yt-dlp pin ${pinned} is current vs GitHub latest ${latest}`);
}

function resolveBundledYtDlpBinary() {
  const exe = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  const bundled = join(ROOT, "packages/service/dist/host/bin", exe);
  if (!existsSync(bundled)) {
    return null;
  }
  return bundled;
}

function runYtDlpProbe(binary, videoId) {
  return new Promise((resolve, reject) => {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const args = [
      "--skip-download",
      `--js-runtimes`,
      `node:${process.execPath}`,
      "--no-playlist",
      "--print",
      "title",
      url,
    ];
    const child = spawn(binary, args, {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`yt-dlp probe timed out after ${YT_DLP_PROBE_TIMEOUT_MS}ms`));
    }, YT_DLP_PROBE_TIMEOUT_MS);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function contractYtDlpProbe() {
  const binary = resolveBundledYtDlpBinary();
  if (binary === null) {
    fail(
      "bundled yt-dlp missing (run npm run build --workspace @collector/service first)",
    );
    return;
  }

  step(`yt-dlp probe (${TARGETS.youtubeVideoId})`);
  let result;
  try {
    result = await runYtDlpProbe(binary, TARGETS.youtubeVideoId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warn(`yt-dlp probe error (soft): ${message}`);
    return;
  }

  const blob = `${result.stdout}\n${result.stderr}`;
  if (/The page needs to be reloaded/i.test(blob)) {
    fail(
      "yt-dlp reported stale player session / outdated binary (The page needs to be reloaded)",
    );
    return;
  }

  const title = result.stdout.trim();
  if (result.code === 0 && title.length > 0) {
    console.log(`yt-dlp title: ${title}`);
    return;
  }

  warn(
    `yt-dlp probe soft-fail: exit=${result.code}, title=${JSON.stringify(title)}, stderr tail: ${result.stderr.trim().slice(-400)}`,
  );
}

/**
 * @param {typeof fetch} baseFetch
 * @param {number} timeoutMs
 */
function fetchWithTimeout(baseFetch, timeoutMs) {
  return async (input, init) => {
    const signal =
      init?.signal ??
      (typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(timeoutMs)
        : undefined);
    return baseFetch(input, { ...init, signal });
  };
}

/** @param {string} relPath */
async function importFromServiceDist(relPath) {
  const abs = join(ROOT, "packages/service/dist", relPath);
  if (!existsSync(abs)) {
    throw new Error(`missing built module ${relPath} (build @collector/service first)`);
  }
  return import(pathToFileURL(abs).href);
}

function assertNonEmptyMetadata(label, ok, value, emptyCheck) {
  if (!ok) {
    fail(`${label}: ${value?.code ?? "unknown"} — ${value?.message ?? "fetch failed"}`);
    return;
  }
  if (emptyCheck(value)) {
    fail(`${label}: HTTP path succeeded but parsed metadata is empty`);
    return;
  }
  console.log(`${label}: OK`);
}

async function contractInstagram() {
  step("Instagram metadata");
  const { fetchInstagramMedia } = await importFromServiceDist(
    "extract/instagram/fetch.js",
  );
  const result = await fetchInstagramMedia(TARGETS.instagram, {
    fetchImpl: fetchWithTimeout(globalThis.fetch, FETCH_TIMEOUT_MS),
  });
  assertNonEmptyMetadata(
    "Instagram",
    result.ok,
    result.ok ? result.value : result,
    (v) => !v.media || v.media.length === 0,
  );
}

async function contractPinterest() {
  step("Pinterest metadata");
  const { fetchPinterestPin } = await importFromServiceDist(
    "extract/pinterest/fetch.js",
  );
  const result = await fetchPinterestPin(TARGETS.pinterest, {
    fetchImpl: fetchWithTimeout(globalThis.fetch, FETCH_TIMEOUT_MS),
  });
  assertNonEmptyMetadata(
    "Pinterest",
    result.ok,
    result.ok ? result.value : result,
    (v) => !v.media || v.media.length === 0,
  );
}

async function contractTwitter() {
  step("Twitter / X metadata");
  const { fetchTwitterContent } = await importFromServiceDist(
    "extract/twitter/fetch.js",
  );
  const result = await fetchTwitterContent(TARGETS.twitter, {
    fetchImpl: fetchWithTimeout(globalThis.fetch, FETCH_TIMEOUT_MS),
  });
  assertNonEmptyMetadata(
    "Twitter",
    result.ok,
    result.ok ? result.value : result,
    (v) => {
      const text = typeof v.text === "string" ? v.text.trim() : "";
      const media = Array.isArray(v.media) ? v.media : [];
      return text.length === 0 && media.length === 0;
    },
  );
}

async function contractReddit() {
  step("Reddit metadata");
  const { fetchRedditPost } = await importFromServiceDist(
    "extract/reddit/fetch.js",
  );
  const result = await fetchRedditPost(TARGETS.reddit, {
    fetchImpl: fetchWithTimeout(globalThis.fetch, FETCH_TIMEOUT_MS),
  });
  if (!result.ok && result.code === "cookies_unavailable") {
    warn(
      `Reddit skipped (soft): ${result.message} — run locally with a browser session for full coverage`,
    );
    return;
  }
  assertNonEmptyMetadata(
    "Reddit",
    result.ok,
    result.ok ? result.value : result,
    (v) => {
      const title = typeof v.title === "string" ? v.title.trim() : "";
      const selftext =
        typeof v.selftext === "string" ? v.selftext.trim() : "";
      const media = Array.isArray(v.media) ? v.media : [];
      return title.length === 0 && selftext.length === 0 && media.length === 0;
    },
  );
}

async function main() {
  if (process.env.COLLECTOR_SKIP_LIVE_CONTRACTS === "1") {
    console.log("SKIP: COLLECTOR_SKIP_LIVE_CONTRACTS=1");
    return;
  }

  const bundledYtDlp = resolveBundledYtDlpBinary();
  if (bundledYtDlp !== null) {
    process.env.COLLECTOR_YT_DLP = bundledYtDlp;
  }

  const pins = loadHostToolchainPins();
  step("yt-dlp pin vs policy and GitHub latest");
  const { pinned, pinnedDate } = assertYtDlpPinFreshness(pins);
  await assertYtDlpNotBehindLatest(pinned, pinnedDate);
  if (hardFailed) {
    process.exitCode = 1;
    return;
  }

  await contractYtDlpProbe();
  await contractInstagram();
  await contractPinterest();
  await contractTwitter();
  await contractReddit();

  if (hardFailed) {
    process.exitCode = 1;
    return;
  }
  console.log("\nOK: live upstream contracts passed");
}

await main();