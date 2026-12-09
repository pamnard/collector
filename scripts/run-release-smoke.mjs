#!/usr/bin/env node
/**
 * Packaged Tauri release smoke (Linux).
 * Requires the AppImage (self-contained resources). The bare
 * `target/release/collector` binary is patched for `.deb` layout and resolves
 * resources from `/usr/lib/Collector`, so it is not used for local smoke.
 *
 * Launches under xvfb with isolated data/config dirs, waits for
 * COLLECTOR_SMOKE_DIR/ready.json, then stops the app and checks the Node host
 * lock is released.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readHostDialFromDataDir } from "./lib/host-token.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const CARGO_TARGET_DIR =
  process.env.CARGO_TARGET_DIR?.trim() || join(ROOT, "src-tauri/target");

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function stopProcessTree(pid) {
  if (typeof pid !== "number" || !Number.isFinite(pid) || pid <= 0) {
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
}

function readProcPpid(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const match = /^PPid:\s+(\d+)/m.exec(status);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

/** All PIDs in the process tree rooted at `rootPid` (including root). */
function processTreePids(rootPid) {
  const childrenByParent = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    const pid = Number(entry);
    const ppid = readProcPpid(pid);
    if (ppid === null) {
      continue;
    }
    const list = childrenByParent.get(ppid) ?? [];
    list.push(pid);
    childrenByParent.set(ppid, list);
  }
  const out = [];
  const stack = [rootPid];
  while (stack.length > 0) {
    const pid = stack.pop();
    out.push(pid);
    const children = childrenByParent.get(pid) ?? [];
    for (const child of children) {
      stack.push(child);
    }
  }
  return out;
}

function signalPids(pids, signal) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // already gone
    }
  }
}

function resolveSmokeAppImage() {
  const appImageDir = join(CARGO_TARGET_DIR, "release/bundle/appimage");
  if (!existsSync(appImageDir)) {
    return null;
  }
  const appImages = readdirSync(appImageDir)
    .filter((name) => name.endsWith(".AppImage"))
    .map((name) => join(appImageDir, name))
    .sort();
  return appImages.length > 0 ? appImages[appImages.length - 1] : null;
}

if (process.platform !== "linux") {
  console.log("SKIP: run-release-smoke.mjs is Linux-only");
  process.exit(0);
}

const BIN = resolveSmokeAppImage();
if (!BIN) {
  fail(
    `missing release AppImage under ${CARGO_TARGET_DIR}/release/bundle/appimage (bare release/collector is not used for smoke)`,
  );
}

const smokeRoot = mkdtempSync(join(tmpdir(), "collector-tauri-smoke-"));
const dataDir = join(smokeRoot, "data");
const configDir = join(smokeRoot, "config");
const smokeDir = join(smokeRoot, "smoke");
const readyPath = join(smokeDir, "ready.json");
mkdirSync(dataDir, { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(smokeDir, { recursive: true });

const env = {
  ...process.env,
  COLLECTOR_DATA_DIR: dataDir,
  COLLECTOR_CONFIG_DIR: configDir,
  COLLECTOR_SMOKE_DIR: smokeDir,
  // AppImages often need this when nested under automation.
  APPIMAGE_EXTRACT_AND_RUN: "1",
};

const useXvfb =
  spawnSync("command", ["-v", "xvfb-run"], {
    shell: true,
    encoding: "utf8",
  }).status === 0;

const args = useXvfb ? ["xvfb-run", "-a", BIN] : [BIN];

console.log(`==> launch ${args.join(" ")}`);
const child = spawn(args[0], args.slice(1), {
  cwd: ROOT,
  env,
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
});

const stderrChunks = [];
child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
});
child.stderr.on("data", (chunk) => {
  stderrChunks.push(chunk);
  process.stderr.write(chunk);
});
const joinedStderr = () => Buffer.concat(stderrChunks).toString("utf8");

const hostLogPath = join(dataDir, "logs", "collector-service.log");
const deadline = Date.now() + 120_000;
try {
  while (Date.now() < deadline) {
    if (existsSync(readyPath)) {
      const ready = readFileSync(readyPath, "utf8");
      console.log(`==> smoke ready marker: ${ready}`);
      break;
    }
    if (child.exitCode !== null) {
      const hostLog = existsSync(hostLogPath)
        ? readFileSync(hostLogPath, "utf8")
        : "(no host log)";
      fail(
        `collector exited before ready marker (code=${child.exitCode})\nstderr:\n${joinedStderr()}\nhost log:\n${hostLog}`,
      );
    }
    await delay(250);
  }
  if (!existsSync(readyPath)) {
    const hostLog = existsSync(hostLogPath)
      ? readFileSync(hostLogPath, "utf8")
      : "(no host log)";
    fail(
      `timed out waiting for smoke ready.json\nstderr:\n${joinedStderr()}\nhost log:\n${hostLog}`,
    );
  }

  const dial = readHostDialFromDataDir(dataDir);
  if (!dial) {
    fail(
      `host token or base-url missing under ${dataDir} after ready.json`,
    );
  }
  const { baseUrl, token } = dial;
  console.log("==> /health with host token");
  const healthBare = await fetch(`${baseUrl}/health`);
  if (healthBare.status !== 401) {
    fail(`/health without Bearer expected 401, got ${healthBare.status}`);
  }
  const health = await fetch(`${baseUrl}/health`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!health.ok) {
    fail(`/health status ${health.status}`);
  }
  const healthBody = await health.json();
  if (!healthBody?.healthy) {
    fail(`/health body ${JSON.stringify(healthBody)}`);
  }

  console.log("==> create + delete note via /api/rpc");
  const rpc = async (method, params) => {
    const response = await fetch(`${baseUrl}/api/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ id: "smoke", method, params }),
    });
    if (!response.ok) {
      fail(`RPC ${method} HTTP ${response.status}`);
    }
    const body = await response.json();
    if (body.error) {
      fail(`RPC ${method}: ${JSON.stringify(body.error)}`);
    }
    return body.result;
  };
  const created = await rpc("createItem", {
    title: "AppImage smoke note",
    content_type: "note",
    content: "# smoke",
  });
  if (!created?.id) {
    fail(`createItem returned no id: ${JSON.stringify(created)}`);
  }
  await rpc("deleteItem", { itemId: created.id });
  console.log("==> note create/delete OK");

  const lockPath = join(dataDir, "collector-service.lock");
  if (!existsSync(lockPath)) {
    fail("expected collector-service.lock while app is running");
  }

  console.log("==> stop host via /api/shutdown, then SIGTERM app");
  try {
    const shutdown = await fetch(`${baseUrl}/api/shutdown`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Connection: "close",
      },
    });
    console.log(`==> /api/shutdown HTTP ${shutdown.status}`);
  } catch (error) {
    console.warn(`==> /api/shutdown failed: ${error}`);
  }

  const tree = child.pid ? processTreePids(child.pid) : [];
  signalPids(tree, "SIGTERM");
  const stopDeadline = Date.now() + 20_000;
  while (Date.now() < stopDeadline) {
    if (!existsSync(lockPath) && child.exitCode !== null) {
      break;
    }
    if (!existsSync(lockPath)) {
      break;
    }
    await delay(100);
  }
  if (existsSync(lockPath) || child.exitCode === null) {
    signalPids(child.pid ? processTreePids(child.pid) : [], "SIGKILL");
    stopProcessTree(child.pid);
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
    await delay(500);
  }

  if (existsSync(lockPath)) {
    fail("collector-service.lock still present after app exit");
  }
  console.log("OK: packaged Tauri smoke passed");
} finally {
  if (child.pid) {
    signalPids(processTreePids(child.pid), "SIGKILL");
  }
  if (child.exitCode === null) {
    stopProcessTree(child.pid);
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
  rmSync(smokeRoot, { recursive: true, force: true });
}
