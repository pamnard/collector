#!/usr/bin/env node
/**
 * Actionable upstream contracts:
 * - version freshness for third-party tools/libs we can bump ourselves
 * - live metadata probes only for our four authored extractors
 *   (Pinterest, Instagram, Twitter/X, Reddit)
 *
 * YouTube is not probed live: we do not own a YouTube parser; freshness of
 * yt-dlp is the fixable signal.
 *
 * Skip offline: COLLECTOR_SKIP_LIVE_CONTRACTS=1
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  evaluateYtDlpPinFreshness,
  loadHostToolchainPins,
  parseYtDlpVersionDate,
} from "./lib/host-toolchain-pins.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FETCH_TIMEOUT_MS = 25_000;

/**
 * Major bumps we deliberately hold. Each entry must name why a newer major
 * is not a same-turn bump (breaking native ABI / API rewrite).
 */
const NPM_MAJOR_HOLD = {
  "better-sqlite3": "native ABI major; requires coordinated rebuild of host bundle",
  sharp: "0.x major-equivalent; requires host native rebuild smoke",
  "@napi-rs/keyring": "major 2 rewrite; host secret store migration needed",
  zod: "major 4 rewrite across @collector/mcp and @collector/shared",
  typescript: "toolchain major; bump via dedicated migration",
  vitest: "major 4/5 runner rewrite; bump via dedicated migration",
  mermaid: "major 12 breaking diagram API",
  katex: "0.19 breaking CSS/API changes",
  "@tanstack/react-table": "major 9 rewrite",
  jsdom: "major 27+; test harness migration",
  "@vitejs/plugin-react": "major 5+ tied to Vite 8",
  vite: "major 8; app build migration",
  "simple-icons": "major 16 glyph renames",
  "@mermaid-js/layout-elk": "major 1 tied to mermaid 12",
  "@testing-library/jest-dom": "major 8 matcher rewrite",
  "@types/better-sqlite3": "tracks better-sqlite3 major hold",
  "@types/node": "tracks Node major; product stays on Node 22 types",
};

/** Stable public targets + RSS discovery for live contract drift. */
const TARGETS = {
  instagram: "https://www.instagram.com/p/CmUv48DLvxd/",
  pinterestFeedRss: "https://www.pinterest.com/pinterest/feed.rss",
  pinterestDeletedPin: "https://www.pinterest.com/pin/2282832581478184/",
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

async function assertNodePinAgainstDist(pins) {
  const pinned = pins.node.version;
  const response = await fetch("https://nodejs.org/dist/index.json", {
    headers: { "User-Agent": "collector-live-contracts" },
  });
  if (!response.ok) {
    throw new Error(`nodejs.org dist index returned HTTP ${response.status}`);
  }
  const releases = await response.json();
  if (!Array.isArray(releases)) {
    throw new Error("nodejs.org dist index is not an array");
  }
  const latest22 = releases.find(
    (entry) =>
      typeof entry?.version === "string" &&
      entry.version.startsWith("v22.") &&
      entry.lts,
  );
  if (!latest22) {
    throw new Error("no LTS Node 22 release found in nodejs.org dist index");
  }
  const latest = latest22.version.replace(/^v/, "");
  if (latest !== pinned) {
    fail(
      `node pin ${pinned} is behind latest Node 22 LTS ${latest}; bump scripts/host-toolchain-pins.json node.version + sha256`,
    );
    return;
  }
  console.log(`node pin ${pinned} matches latest Node 22 LTS`);
}

function runCaptured(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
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
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * Parse `npm outdated --json` rows. Fail on wanted > current (compatible drift).
 * Fail on latest major for key host pins unless listed in NPM_MAJOR_HOLD.
 */
async function assertNpmPackagesFresh(pins) {
  const result = await runCaptured("npm", ["outdated", "--json", "--long"]);
  // npm outdated exits 1 when anything is outdated.
  let rows = {};
  if (result.stdout.trim().length > 0) {
    try {
      rows = JSON.parse(result.stdout);
    } catch (error) {
      fail(
        `npm outdated --json returned non-JSON (exit ${result.code}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
  }

  /** @type {string[]} */
  const compatibleDrift = [];
  /** @type {string[]} */
  const keyLatestDrift = [];

  const keyHostNames = new Set([
    "playwright",
    "sharp",
    "better-sqlite3",
    "@napi-rs/keyring",
    "@huggingface/transformers",
    "ffmpeg-static",
  ]);

  for (const [name, info] of Object.entries(rows)) {
    const current = String(info.current ?? "");
    const wanted = String(info.wanted ?? "");
    const latest = String(info.latest ?? "");
    if (current && wanted && current !== wanted) {
      compatibleDrift.push(`${name}: current=${current} wanted=${wanted}`);
    }
    if (
      keyHostNames.has(name) &&
      current &&
      latest &&
      current !== latest &&
      !NPM_MAJOR_HOLD[name]
    ) {
      keyLatestDrift.push(`${name}: current=${current} latest=${latest}`);
    }
  }

  if (compatibleDrift.length > 0) {
    fail(
      `npm compatible packages are behind wanted (run npm update / bump ranges):\n  - ${compatibleDrift.join("\n  - ")}`,
    );
  } else {
    console.log("npm packages: no wanted>current drift");
  }

  // Host pin versions must match latest unless held.
  const pinChecks = [
    ["playwright", pins.playwright.version],
    ["sharp", pins.sharp.version],
    ["better-sqlite3", pins.betterSqlite3.version],
    ["@napi-rs/keyring", pins.napiRsKeyring.version],
  ];
  for (const [name, pinned] of pinChecks) {
    const row = rows[name];
    const latest = row ? String(row.latest ?? "") : "";
    if (!latest) {
      continue;
    }
    if (pinned === latest) {
      console.log(`host pin ${name}@${pinned} matches npm latest`);
      continue;
    }
    if (NPM_MAJOR_HOLD[name]) {
      console.log(
        `host pin ${name}@${pinned} behind latest ${latest} (held: ${NPM_MAJOR_HOLD[name]})`,
      );
      continue;
    }
    keyLatestDrift.push(`${name}: pin=${pinned} latest=${latest}`);
  }

  if (keyLatestDrift.length > 0) {
    fail(
      `key host packages behind latest without an NPM_MAJOR_HOLD reason:\n  - ${keyLatestDrift.join("\n  - ")}`,
    );
  }
}

async function assertCargoLockFresh() {
  const result = await runCaptured("cargo", [
    "update",
    "--dry-run",
    "--manifest-path",
    "src-tauri/Cargo.toml",
  ]);
  const blob = `${result.stdout}\n${result.stderr}`;
  const updates = [
    ...blob.matchAll(/^\s*Updating\s+(\S+)\s+v(\S+)\s+->\s+v(\S+)/gm),
  ].map((m) => `${m[1]} ${m[2]} -> ${m[3]}`);
  if (updates.length > 0) {
    fail(
      `Cargo.lock behind latest compatible crates (run cargo update):\n  - ${updates.join("\n  - ")}`,
    );
    return;
  }
  if (result.code !== 0) {
    fail(
      `cargo update --dry-run failed (exit ${result.code}); cannot confirm Cargo.lock freshness:\n${blob.trim()}`,
    );
    return;
  }
  console.log("Cargo.lock: latest compatible within Cargo.toml ranges");
}

/** @param {string} relPath */
async function importFromServiceDist(relPath) {
  const abs = join(ROOT, "packages/service/dist", relPath);
  if (!existsSync(abs)) {
    throw new Error(`missing built module ${relPath} (build @collector/service first)`);
  }
  return import(pathToFileURL(abs).href);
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
    (v) => !v.media || v.media.length === 0 || !v.authorUsername,
  );
}

async function discoverLivePinterestPinIds(fetchImpl) {
  const response = await fetchImpl(TARGETS.pinterestFeedRss, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
  });
  if (!response.ok) {
    throw new Error(`Pinterest RSS returned HTTP ${response.status}`);
  }
  const rss = await response.text();
  const ids = [
    ...new Set([...rss.matchAll(/\/pin\/(\d{8,24})\//g)].map((m) => m[1])),
  ];
  return ids.slice(0, 2);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function contractPinterest() {
  step("Pinterest metadata (live RSS pins + deleted 404 pin)");
  const { fetchPinterestPin } = await importFromServiceDist(
    "extract/pinterest/fetch.js",
  );
  const timedFetch = fetchWithTimeout(globalThis.fetch, FETCH_TIMEOUT_MS);

  let livePinIds;
  try {
    livePinIds = await discoverLivePinterestPinIds(timedFetch);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(`Pinterest RSS pin discovery failed: ${message}`);
    return;
  }

  if (livePinIds.length < 2) {
    fail(
      `Pinterest RSS yielded too few live pin IDs (${livePinIds.length}); cannot verify SSR shells`,
    );
    return;
  }

  for (const pinId of livePinIds) {
    await pause(800);
    const result = await fetchPinterestPin(
      `https://www.pinterest.com/pin/${pinId}/`,
      { fetchImpl: timedFetch },
    );
    assertNonEmptyMetadata(
      `Pinterest (${pinId})`,
      result.ok,
      result.ok ? result.value : result,
      (v) => !v.media || v.media.length === 0,
    );
  }

  await pause(800);
  const deletedResult = await fetchPinterestPin(TARGETS.pinterestDeletedPin, {
    fetchImpl: timedFetch,
  });
  if (deletedResult.ok || deletedResult.code !== "not_found") {
    fail(
      `Pinterest deleted pin expected not_found, got ${JSON.stringify(deletedResult)}`,
    );
    return;
  }
  console.log("Pinterest (deleted pin -> not_found): OK");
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
    if (process.env.GITHUB_ACTIONS === "true") {
      warn(
        `Reddit skipped in headless GitHub Actions without browser cookies: ${result.message}`,
      );
      return;
    }
    fail(`Reddit failed locally without cookies: ${result.message}`);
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

function resolveBundledYtDlpBinary() {
  const exe = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  const bundled = join(ROOT, "packages/service/dist/host/bin", exe);
  if (!existsSync(bundled)) {
    return null;
  }
  return bundled;
}

async function main() {
  if (process.env.COLLECTOR_SKIP_LIVE_CONTRACTS === "1") {
    console.log("SKIP: COLLECTOR_SKIP_LIVE_CONTRACTS=1");
    return;
  }

  // Reddit (and other cookie readers) resolve browser cookies via yt-dlp;
  // point at the bundled binary without probing YouTube.
  const bundledYtDlp = resolveBundledYtDlpBinary();
  if (bundledYtDlp !== null) {
    process.env.COLLECTOR_YT_DLP = bundledYtDlp;
  }

  const pins = loadHostToolchainPins();

  step("yt-dlp pin vs policy and GitHub latest");
  const { pinned, pinnedDate } = assertYtDlpPinFreshness(pins);
  await assertYtDlpNotBehindLatest(pinned, pinnedDate);

  step("Node 22 pin vs nodejs.org LTS");
  await assertNodePinAgainstDist(pins);

  step("npm package freshness (wanted + key host latest)");
  await assertNpmPackagesFresh(pins);

  step("Cargo.lock compatible freshness");
  await assertCargoLockFresh();

  // Always run own extractors even if freshness already failed — both signals
  // must show in one run (stale dep ≠ silent skip of Pinterest/IG/X/Reddit).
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
