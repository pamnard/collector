#!/usr/bin/env node
/**
 * Isolated packaged domain host smoke (#317 / #304 / #1015).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadHostToolchainPins } from "./lib/host-toolchain-pins.mjs";
import { spawnSupervisedHost } from "./lib/supervised-host-harness.mjs";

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
  "node-sharp-worker.mjs",
  "host_os_native.node",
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
const ipcDir = mkdtempSync(join(tmpdir(), "collector-isolated-ipc-"));
const agentSock = isWin
  ? `\\\\.\\pipe\\collector-isolated-smoke-${Date.now()}`
  : join(ipcDir, "agent.sock");

console.log(`==> copy packaged host → ${hostDir}`);
cpSync(PACKAGED_HOST, hostDir, { recursive: true });

let supervised;
try {
  const ytdlpBin = join(hostDir, "bin", isWin ? "yt-dlp.exe" : "yt-dlp");
  const ffmpegBin = join(hostDir, "bin", isWin ? "ffmpeg.exe" : "ffmpeg");
  assertBinVersion(ytdlpBin, "yt-dlp", pins.ytDlp.version);
  assertBinVersion(ffmpegBin, "ffmpeg", null, "-version");

  const bareNode = join(hostDir, isWin ? "node.exe" : "node");
  const bareCli = join(hostDir, "cli.js");
  const unauthenticatedLaunch = spawnSync(
    bareNode,
    [bareCli, "serve", "--data-dir", dataDir, "--port", "0"],
    {
      cwd: hostDir,
      encoding: "utf8",
      input: "",
      env: { ...process.env, PATH: "/nonexistent" },
    },
  );
  if (unauthenticatedLaunch.status === 0) {
    fail("manual cli.js serve without supervisor handshake must exit non-zero");
  }

  supervised = await spawnSupervisedHost({
    execPath: bareNode,
    cliPath: bareCli,
    dataDir,
    agentIpcPath: agentSock,
    cwd: hostDir,
    timeoutMs: READY_TIMEOUT_MS,
    echoStdout: true,
    env: {
      ...process.env,
      PATH: "/nonexistent",
      COLLECTOR_EMBEDDINGS_ENGINE: "fake",
    },
  });
  const { ready, token } = supervised;
  if (!ready?.baseUrl) {
    fail(`invalid READY payload: ${JSON.stringify(ready)}`);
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

  // #1016: feed valid SVG + malformed SVG + unexpected binary formats into packaged host
  const validSvgB64 = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="#0ea5e9"/><text x="16" y="90" font-size="20" fill="#fff">Collector #1016</text></svg>',
  ).toString("base64");
  const brokenSvgB64 = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><g>',
  ).toString("base64");
  const unexpectedBinB64 = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x42]).toString(
    "base64",
  );

  const attachedMedia = await rpc(ready.baseUrl, token, "attachMediaFiles", {
    itemId: created.id,
    files: [
      { name: "broken.svg", dataBase64: brokenSvgB64 },
      { name: "mystery.unforeseen", dataBase64: unexpectedBinB64 },
      { name: "figure.svg", dataBase64: validSvgB64 },
    ],
  });
  if (!Array.isArray(attachedMedia) || attachedMedia.length !== 3) {
    fail(
      `attachMediaFiles expected 3 entries, got ${JSON.stringify(attachedMedia)}`,
    );
  }
  const brokenEntry = attachedMedia.find((m) => m.filename === "broken.svg");
  const validEntry = attachedMedia.find((m) => m.filename === "figure.svg");
  const mysteryEntry = attachedMedia.find(
    (m) => m.filename === "mystery.unforeseen",
  );
  if (!brokenEntry?.absolute_path || !validEntry?.absolute_path || !mysteryEntry?.absolute_path) {
    fail(`missing absolute_path on attached media: ${JSON.stringify(attachedMedia)}`);
  }

  const deriveBadRes = await fetch(
    `${ready.baseUrl}/media/derive?path=${encodeURIComponent(brokenEntry.absolute_path)}&w=256&token=${encodeURIComponent(token)}`,
  );
  if (deriveBadRes.status !== 415) {
    fail(`/media/derive on broken.svg expected 415, got ${deriveBadRes.status}`);
  }
  const deriveMysteryRes = await fetch(
    `${ready.baseUrl}/media/derive?path=${encodeURIComponent(mysteryEntry.absolute_path)}&w=256&token=${encodeURIComponent(token)}`,
  );
  if (deriveMysteryRes.status !== 415) {
    fail(
      `/media/derive on mystery.unforeseen expected 415, got ${deriveMysteryRes.status}`,
    );
  }
  const deriveValidRes = await fetch(
    `${ready.baseUrl}/media/derive?path=${encodeURIComponent(validEntry.absolute_path)}&w=256&token=${encodeURIComponent(token)}`,
  );
  if (deriveValidRes.status !== 200) {
    fail(
      `/media/derive on figure.svg expected 200, got ${deriveValidRes.status}`,
    );
  }
  const rawMysteryRes = await fetch(
    `${ready.baseUrl}/media/file?path=${encodeURIComponent(mysteryEntry.absolute_path)}&token=${encodeURIComponent(token)}`,
  );
  if (rawMysteryRes.status !== 200) {
    fail(
      `/media/file on mystery.unforeseen expected 200, got ${rawMysteryRes.status}`,
    );
  }

  // Wait briefly for background generateCover fallback (broken.svg -> figure.svg) and verify thumbnails + health.
  const coverWaitStart = Date.now();
  let resolvedThumb = null;
  while (Date.now() - coverWaitStart < 15_000) {
    const thumbRows = await rpc(
      ready.baseUrl,
      token,
      "resolveItemThumbnailPaths",
      { items: [{ id: created.id, thumbnail: null }] },
    );
    if (Array.isArray(thumbRows) && thumbRows[0]?.path) {
      resolvedThumb = thumbRows[0];
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!resolvedThumb?.path) {
    fail(
      `expected fallback cover from figure.svg after broken.svg skip, got ${JSON.stringify(resolvedThumb)}`,
    );
  }
  console.log("==> #1016 packaged media attach/cover/derive/file checks OK");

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

  // Restart packaged host on the same dataDir with unexpected/broken media on disk (#1016 startup re-sync check)
  const firstExit = await supervised.stop();
  if (firstExit.code !== 0 && firstExit.signal !== "SIGTERM") {
    fail(`first host stop failed: ${JSON.stringify(firstExit)}`);
  }
  supervised = await spawnSupervisedHost({
    execPath: bareNode,
    cliPath: bareCli,
    dataDir,
    agentIpcPath: agentSock,
    cwd: hostDir,
    timeoutMs: READY_TIMEOUT_MS,
    echoStdout: true,
    env: {
      ...process.env,
      PATH: "/nonexistent",
      COLLECTOR_EMBEDDINGS_ENGINE: "fake",
    },
  });
  const reopenedItem = await rpc(
    supervised.ready.baseUrl,
    supervised.token,
    "getItemById",
    { itemId: created.id },
  );
  if (reopenedItem?.item?.id !== created.id) {
    fail(`reopened item mismatch after restart: ${JSON.stringify(reopenedItem)}`);
  }
  const listedAfterRestart = await rpc(
    supervised.ready.baseUrl,
    supervised.token,
    "listItemMedia",
    { itemId: created.id },
  );
  if (!Array.isArray(listedAfterRestart) || listedAfterRestart.length !== 3) {
    fail(
      `expected 3 vault media files after restart, got ${JSON.stringify(listedAfterRestart)}`,
    );
  }
  console.log("==> #1016 cold restart & vault re-sync with unexpected media OK");

  await rpc(supervised.ready.baseUrl, supervised.token, "deleteItem", {
    itemId: created.id,
  });
  console.log("==> deleted smoke item");

  const exit = await supervised.stop();
  if (exit.code !== 0 && exit.signal !== "SIGTERM") {
    fail(`clean stdin EOF shutdown failed: ${JSON.stringify(exit)}`);
  }

  console.log("OK: packaged host isolation smoke passed");
} catch (error) {
  if (supervised) {
    try {
      supervised.child.kill("SIGKILL");
    } catch {
      // already dead
    }
  }
  fail(error instanceof Error ? error.message : error);
} finally {
  rmSync(hostDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(ipcDir, { recursive: true, force: true });
}
