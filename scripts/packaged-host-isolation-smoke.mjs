#!/usr/bin/env node
/**
 * Isolated packaged domain host smoke (#317 / #304).
 * Copies `src-tauri/resources/collector-service-host` to a temp dir, launches
 * with PATH stripped so only bundled node/ffmpeg/yt-dlp/chromium are visible.
 *
 * Run after `npm run prepare:service-host`.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadHostToolchainPins } from "./lib/host-toolchain-pins.mjs";
import { hostTokenPath } from "./lib/host-token.mjs";
import { waitForServiceReady } from "./lib/wait-for-service-ready.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGED_HOST = join(
  ROOT,
  "src-tauri/resources/collector-service-host",
);
const READY_TIMEOUT_MS = 60_000;
const EXPORT_POLL_MS = 250;
const EXPORT_TIMEOUT_MS = 120_000;

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

/**
 * @param {string} baseUrl
 * @param {string} token
 * @param {string} method
 * @param {Record<string, unknown>} [params]
 */
async function rpc(baseUrl, token, method, params = {}) {
  const response = await fetch(`${baseUrl}/api/rpc`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ id: "smoke", method, params }),
  });
  if (!response.ok) {
    throw new Error(`RPC ${method} HTTP ${response.status}`);
  }
  const body = await response.json();
  if (body.error) {
    throw new Error(`RPC ${method}: ${JSON.stringify(body.error)}`);
  }
  return body.result;
}

function spawnHostBundledNode(hostDir, dataDir) {
  const nodeBin = join(hostDir, "node");
  const cli = join(hostDir, "cli.js");
  if (!existsSync(nodeBin) || !existsSync(cli)) {
    fail(`isolated host missing node or cli.js under ${hostDir}`);
  }
  return spawn(nodeBin, [cli, "serve", "--data-dir", dataDir, "--port", "0"], {
    cwd: hostDir,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: "/nonexistent",
      COLLECTOR_EMBEDDINGS_ENGINE: "fake",
    },
  });
}

function assertBinVersion(binPath, label, pinsVersion, versionArg = "--version") {
  if (!existsSync(binPath)) {
    fail(`${label} missing at ${binPath}`);
  }
  const isolatedEnv = { ...process.env, PATH: "/nonexistent" };
  let text;
  try {
    text = execFileSync(binPath, [versionArg], {
      encoding: "utf8",
      env: isolatedEnv,
      maxBuffer: 1024 * 1024,
    }).trim();
  } catch (error) {
    const err = error;
    const stdout = err.stdout?.toString?.("utf8") ?? String(err.stdout ?? "");
    const stderr = err.stderr?.toString?.("utf8") ?? String(err.stderr ?? "");
    fail(
      `${label} ${versionArg} failed (code=${err.status ?? "?"}): ${stderr || stdout || err.message}`,
    );
  }
  if (pinsVersion && !text.includes(pinsVersion)) {
    fail(
      `${label} version mismatch: expected pin ${pinsVersion}, got ${text.split(/\r?\n/)[0]}`,
    );
  }
  console.log(`==> ${label}: ${text.split(/\r?\n/)[0]}`);
}

const isWin = process.platform === "win32";
const requiredPackagedFiles = [
  "cli.js",
  isWin ? "node.exe" : "node",
  isWin ? "collector-mcp.cmd" : "collector-mcp",
  "node-sql-worker.mjs",
  "node_modules/@fontsource/golos-text/package.json",
  "node_modules/katex/package.json",
  "node_modules/mermaid/dist/mermaid.min.js",
  join("bin", isWin ? "yt-dlp.exe" : "yt-dlp"),
  join("bin", isWin ? "ffmpeg.exe" : "ffmpeg"),
];
for (const rel of requiredPackagedFiles) {
  if (!existsSync(join(PACKAGED_HOST, rel))) {
    fail(
      `packaged host missing required file ${rel} under ${PACKAGED_HOST} — run npm run prepare:service-host first`,
    );
  }
}

const pins = loadHostToolchainPins();
const hostDir = mkdtempSync(join(tmpdir(), "collector-isolated-host-"));
const dataDir = mkdtempSync(join(tmpdir(), "collector-isolated-data-"));

console.log(`==> copy packaged host → ${hostDir}`);
cpSync(PACKAGED_HOST, hostDir, { recursive: true });

/** @type {import("node:child_process").ChildProcess | undefined} */
let child;
try {
  const ytdlpBin = join(hostDir, "bin", isWin ? "yt-dlp.exe" : "yt-dlp");
  const ffmpegBin = join(hostDir, "bin", isWin ? "ffmpeg.exe" : "ffmpeg");
  assertBinVersion(ytdlpBin, "yt-dlp", pins.ytDlp.version);
  assertBinVersion(ffmpegBin, "ffmpeg", null, "-version");

  child = spawnHostBundledNode(hostDir, dataDir);
  const ready = await waitForServiceReady(child, {
    timeoutMs: READY_TIMEOUT_MS,
    echoStdout: true,
  });
  if (!ready?.baseUrl) {
    fail(`invalid READY payload: ${JSON.stringify(ready)}`);
  }

  const token = readFileSync(hostTokenPath(dataDir), "utf8").trim();
  if (!token) {
    fail("host token empty");
  }

  const healthBare = await fetch(`${ready.baseUrl}/health`);
  if (healthBare.status !== 401) {
    fail(`/health without Bearer expected 401, got ${healthBare.status}`);
  }
  const health = await fetch(`${ready.baseUrl}/health`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!health.ok) {
    fail(`/health status ${health.status}`);
  }
  const healthBody = await health.json();
  if (!healthBody?.healthy) {
    fail(`/health body ${JSON.stringify(healthBody)}`);
  }

  const created = await rpc(ready.baseUrl, token, "createItem", {
    title: "Isolation smoke",
    content_type: "note",
    content: "# Привет\n\n$m = 1$",
  });
  if (!created?.id) {
    fail(`createItem returned no id: ${JSON.stringify(created)}`);
  }
  console.log(`==> created item ${created.id}`);

  const { jobId } = await rpc(ready.baseUrl, token, "exportItemPdf", {
    itemId: created.id,
  });
  const startedAt = Date.now();
  let downloadPath = null;
  while (Date.now() - startedAt < EXPORT_TIMEOUT_MS) {
    const snap = await rpc(ready.baseUrl, token, "getExportItemPdfJob", {
      jobId,
    });
    if (snap?.status === "succeeded" && snap?.result?.downloadPath) {
      downloadPath = snap.result.downloadPath;
      break;
    }
    if (snap?.status === "failed") {
      fail(`exportItemPdf job failed: ${JSON.stringify(snap)}`);
    }
    await new Promise((r) => setTimeout(r, EXPORT_POLL_MS));
  }
  if (!downloadPath) {
    fail("exportItemPdf job did not succeed in time");
  }
  const pdfUrl = new URL(
    downloadPath,
    `${ready.baseUrl.replace(/\/+$/, "")}/`,
  );
  pdfUrl.searchParams.set("token", token);
  const pdfRes = await fetch(pdfUrl);
  if (!pdfRes.ok) {
    fail(`PDF download HTTP ${pdfRes.status}`);
  }
  const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
  const head = String.fromCharCode(...pdfBytes.slice(0, 5));
  if (head !== "%PDF-") {
    fail(`PDF magic mismatch: ${head}`);
  }
  console.log(`==> export PDF OK (${pdfBytes.byteLength} bytes)`);

  await rpc(ready.baseUrl, token, "deleteItem", { itemId: created.id });
  console.log("==> deleted smoke item");

  child.kill("SIGTERM");
  await new Promise((resolve) => {
    child.on("exit", () => resolve());
    setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // gone
      }
      resolve();
    }, 10_000);
  });

  console.log("OK: packaged host isolation smoke passed");
} catch (error) {
  if (child) {
    try {
      child.kill("SIGKILL");
    } catch {
      // already dead
    }
  }
  fail(error instanceof Error ? error.message : String(error));
} finally {
  rmSync(hostDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
}