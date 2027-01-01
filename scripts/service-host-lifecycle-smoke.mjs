/**
 * Domain host lifecycle / sole-writer OS lock smoke (#554 / #1015).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateEphemeralToken,
  spawnSupervisedHost,
  waitForExit,
  writeSupervisorHandshake,
} from "./lib/supervised-host-harness.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "packages/service/dist/host/cli.js");
const LOCK_NAME = "collector-service.lock";

function fail(message) {
  console.error("FAIL:", message);
  process.exitCode = 1;
}

const rootTmp = mkdtempSync(join(tmpdir(), "collector-service-lifecycle-"));
const dataDir = join(rootTmp, "data");
const lockPath = join(dataDir, LOCK_NAME);
const sockPath =
  process.platform === "win32"
    ? `\\\\.\\pipe\\collector-lifecycle-smoke-${Date.now()}`
    : join(rootTmp, "agent.sock");

let first;
let third;

try {
  first = await spawnSupervisedHost({
    cliPath: CLI,
    dataDir,
    agentIpcPath: sockPath,
    cwd: ROOT,
  });
  if (!existsSync(lockPath)) {
    throw new Error("lock file missing after READY");
  }
  if (statSync(lockPath).size !== 0) {
    throw new Error("collector-service.lock must be 0 bytes (OS descriptor lock)");
  }

  const ping = await fetch(`${first.ready.baseUrl}/ping`);
  if (!ping.ok) {
    throw new Error(`/ping status ${ping.status}`);
  }

  // Second supervised host on the same dataDir must exit 3 (OS lock held).
  const second = spawn(
    process.execPath,
    [CLI, "serve", "--data-dir", dataDir, "--port", "0"],
    {
      cwd: ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, COLLECTOR_TEST_AGENT_IPC_PATH: sockPath },
    },
  );
  second.stderr.on("data", (chunk) => process.stderr.write(chunk));
  second.stdout.on("data", () => {});
  writeSupervisorHandshake(second, generateEphemeralToken());
  const secondExit = await waitForExit(second);
  if (secondExit.code !== 3) {
    throw new Error(
      `second serve expected exit 3 (lock), got code=${secondExit.code} signal=${secondExit.signal}`,
    );
  }

  const firstExit = await first.stop();
  if (firstExit.code !== 0 && firstExit.signal !== "SIGTERM") {
    throw new Error(
      `first host unclean exit code=${firstExit.code} signal=${firstExit.signal}`,
    );
  }

  third = await spawnSupervisedHost({
    cliPath: CLI,
    dataDir,
    agentIpcPath: sockPath,
    cwd: ROOT,
  });
  if (!existsSync(lockPath) || statSync(lockPath).size !== 0) {
    throw new Error("0-byte lock file missing after third READY");
  }
  await third.stop();

  console.log(
    "OK: sole-writer 0-byte OS lock — first READY, second exit 3, stdin EOF releases lock, third READY",
  );
} catch (error) {
  for (const s of [first, third]) {
    if (!s) {
      continue;
    }
    try {
      s.child.kill("SIGKILL");
    } catch {
      // gone
    }
  }
  fail(error instanceof Error ? error.message : error);
} finally {
  rmSync(rootTmp, { recursive: true, force: true });
}
