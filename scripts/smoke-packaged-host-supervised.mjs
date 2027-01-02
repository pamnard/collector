#!/usr/bin/env node
/**
 * Packaged host supervised READY + stdin EOF shutdown smoke.
 * Runs under the bundled Node binary inside collector-service-host/.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const hostOut = process.argv[2] || dirname(fileURLToPath(import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), "collector-host-bundle-smoke-"));
const ipcPath =
  process.platform === "win32"
    ? `\\\\.\\pipe\\collector-bundle-smoke-${process.pid}`
    : join(dataDir, "agent.sock");

const child = spawn(
  process.execPath,
  [
    "./cli.js",
    "serve",
    "--data-dir",
    dataDir,
    "--config-dir",
    join(dataDir, "config"),
    "--port",
    "0",
  ],
  {
    cwd: hostOut,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      COLLECTOR_TEST_AGENT_IPC_PATH: ipcPath,
      COLLECTOR_SMOKE_TRACE: "1",
    },
  },
);

let out = "";
let err = "";
let readySeen = false;

const timeout = setTimeout(() => {
  console.error("FAIL: packaged host supervised smoke timed out after 25s");
  if (out) console.error("stdout:", out);
  if (err) console.error("stderr:", err);
  child.kill("SIGKILL");
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(1);
}, 25000);

child.stdin.write(
  "COLLECTOR_SUPERVISOR_HANDSHAKE " +
    JSON.stringify({ version: 1, token: "0123456789abcdef0123456789abcdef" }) +
    "\n",
);

child.stdout.on("data", (chunk) => {
  out += chunk.toString("utf8");
  const idx = out.indexOf("COLLECTOR_SERVICE_READY ");
  if (!readySeen && idx >= 0 && out.indexOf("\n", idx) >= 0) {
    readySeen = true;
    const line = out.slice(idx, out.indexOf("\n", idx));
    const ready = JSON.parse(line.slice("COLLECTOR_SERVICE_READY ".length));
    if (!ready.wsEventsUrl || !ready.baseUrl) {
      console.error("FAIL: READY missing wsEventsUrl/baseUrl:", line);
      child.kill("SIGKILL");
      process.exit(1);
    }
    if (existsSync(join(dataDir, "collector-service.host-token"))) {
      console.error("FAIL: unexpected collector-service.host-token on disk");
      child.kill("SIGKILL");
      process.exit(1);
    }
    if (existsSync(join(dataDir, "collector-service.base-url"))) {
      console.error("FAIL: unexpected collector-service.base-url on disk");
      child.kill("SIGKILL");
      process.exit(1);
    }
    const lockPath = join(dataDir, "collector-service.lock");
    if (!existsSync(lockPath) || statSync(lockPath).size !== 0) {
      console.error("FAIL: collector-service.lock missing or non-zero size");
      child.kill("SIGKILL");
      process.exit(1);
    }
    child.stdin.end();
  }
});

child.stderr.on("data", (chunk) => {
  const text = chunk.toString("utf8");
  err += text;
  process.stderr.write(text);
});

child.on("error", (spawnErr) => {
  clearTimeout(timeout);
  console.error("FAIL: failed to spawn packaged host:", spawnErr);
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(1);
});

child.on("exit", (code, signal) => {
  clearTimeout(timeout);
  rmSync(dataDir, { recursive: true, force: true });
  if (code !== 0 || !readySeen) {
    console.error(
      `FAIL: packaged host exited (code=${code}, signal=${signal}, readySeen=${readySeen})`,
    );
    if (out) console.error("stdout:", out);
    process.exit(code || 1);
  }
  process.exit(0);
});
