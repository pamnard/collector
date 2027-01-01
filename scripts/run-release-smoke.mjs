#!/usr/bin/env node
/**
 * Packaged Tauri release smoke (Linux, #1015).
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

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

function ipcRpc(socketPath, method, params = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({ id: "smoke", method, params });
    const req = http.request(
      {
        socketPath,
        path: "/api/rpc",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        });
      },
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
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
const cacheDir = join(smokeRoot, "cache");
const runtimeDir = join(smokeRoot, "runtime");
const shimDir = join(smokeRoot, "bin");
const smokeDir = join(smokeRoot, "smoke");
const readyPath = join(smokeDir, "ready.json");
mkdirSync(dataDir, { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(cacheDir, { recursive: true });
mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
mkdirSync(shimDir, { recursive: true });
mkdirSync(smokeDir, { recursive: true });

const env = {
  ...process.env,
  COLLECTOR_DATA_DIR: dataDir,
  COLLECTOR_CONFIG_DIR: configDir,
  COLLECTOR_SHIM_BIN_DIR: shimDir,
  COLLECTOR_SMOKE_DIR: smokeDir,
  XDG_CACHE_HOME: cacheDir,
  XDG_RUNTIME_DIR: runtimeDir,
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

  // 1. No on-disk credentials or plain-text PID lockfile
  if (existsSync(join(dataDir, "collector-service.base-url"))) {
    fail("collector-service.base-url must not exist on disk");
  }
  if (existsSync(join(dataDir, "collector-service.host-token"))) {
    fail("collector-service.host-token must not exist on disk");
  }
  const lockPath = join(dataDir, "collector-service.lock");
  if (!existsSync(lockPath) || statSync(lockPath).size !== 0) {
    fail("collector-service.lock must exist as an empty 0-byte file");
  }

  // 2. Verify PR_SET_DUMPABLE=0 on Collector processes (/proc/<pid>/environ unreadable)
  const treePids = child.pid ? processTreePids(child.pid) : [];
  for (const pid of treePids) {
    try {
      const comm = readFileSync(`/proc/${pid}/comm`, "utf8").trim();
      if (comm.includes("collector") || comm === "node") {
        let envReadable = false;
        try {
          readFileSync(`/proc/${pid}/environ`);
          envReadable = true;
        } catch {
          envReadable = false;
        }
        if (envReadable) {
          fail(`/proc/${pid}/environ (${comm}) must not be readable (PR_SET_DUMPABLE=0)`);
        }
      }
    } catch {
      // process may have exited
    }
  }
  console.log("==> PR_SET_DUMPABLE=0 verified on Collector processes");

  // 3. Dedicated 0600 agent.sock + shims
  const sockPath = join(runtimeDir, "com.collector.app", "agent.sock");
  if (!existsSync(sockPath)) {
    fail(`missing scoped agent socket at ${sockPath}`);
  }
  if ((statSync(sockPath).mode & 0o777) !== 0o600) {
    fail(`agent.sock permissions must be 0600, got ${(statSync(sockPath).mode & 0o777).toString(8)}`);
  }

  const cliShim = join(shimDir, "collector-cli");
  const mcpShim = join(shimDir, "collector-mcp");
  if (!existsSync(cliShim) || !existsSync(mcpShim)) {
    fail("collector-cli / collector-mcp shims missing");
  }

  // 4. Zero-flag collector-cli works and internal UI RPCs are rejected
  const healthOut = execFileSync(cliShim, ["health"], { env, encoding: "utf8" });
  if (!JSON.parse(healthOut).healthy) {
    fail(`collector-cli health failed: ${healthOut}`);
  }
  const createdOut = execFileSync(
    cliShim,
    ["create-item", "--title", "AppImage smoke note", "--type", "note", "--content", "# smoke"],
    { env, encoding: "utf8" },
  );
  const created = JSON.parse(createdOut);
  if (!created?.id) {
    fail(`create-item returned no id: ${createdOut}`);
  }
  execFileSync(cliShim, ["delete-item", created.id], { env, encoding: "utf8" });

  const internalRes = await ipcRpc(sockPath, "getDataDirectory");
  if (internalRes.error?.code !== "unknown_method") {
    fail(`expected unknown_method for getDataDirectory on agent.sock, got ${JSON.stringify(internalRes)}`);
  }
  console.log("==> zero-flag collector-cli + scoped agent.sock verified");

  // 5. Clean SIGTERM shutdown
  const tree = child.pid ? processTreePids(child.pid) : [];
  signalPids(tree, "SIGTERM");
  const stopDeadline = Date.now() + 20_000;
  while (Date.now() < stopDeadline) {
    if (child.exitCode !== null) {
      break;
    }
    await delay(100);
  }
  if (child.exitCode === null) {
    signalPids(child.pid ? processTreePids(child.pid) : [], "SIGKILL");
    stopProcessTree(child.pid);
    await delay(500);
  }

  if (child.exitCode === null) {
    fail("collector app did not exit after SIGTERM");
  }
  console.log("OK: packaged Tauri smoke passed");
} finally {
  if (child.pid) {
    signalPids(processTreePids(child.pid), "SIGKILL");
  }
  if (child.exitCode === null) {
    stopProcessTree(child.pid);
  }
  rmSync(smokeRoot, { recursive: true, force: true });
}
