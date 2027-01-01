/**
 * Out-of-band service host health smoke (#151 / #551 / #1015).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSupervisedHost } from "./lib/supervised-host-harness.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "packages/service/dist/host/cli.js");

function fail(message) {
  console.error("FAIL:", message);
  process.exitCode = 1;
}

const rootTmp = mkdtempSync(join(tmpdir(), "collector-service-host-smoke-"));
const dataDir = join(rootTmp, "data");
const sockPath =
  process.platform === "win32"
    ? `\\\\.\\pipe\\collector-health-smoke-${Date.now()}`
    : join(rootTmp, "agent.sock");

let supervised;
try {
  supervised = await spawnSupervisedHost({
    cliPath: CLI,
    dataDir,
    agentIpcPath: sockPath,
    cwd: ROOT,
  });
  const { ready, token } = supervised;
  if (!ready?.baseUrl || !ready?.port || !ready?.wsEventsUrl) {
    throw new Error(`invalid READY payload: ${JSON.stringify(ready)}`);
  }

  if (existsSync(join(dataDir, "collector-service.host-token"))) {
    throw new Error("collector-service.host-token must not be written to disk");
  }
  if (existsSync(join(dataDir, "collector-service.base-url"))) {
    throw new Error("collector-service.base-url must not be written to disk");
  }

  const ping = await fetch(`${ready.baseUrl}/ping`);
  if (!ping.ok) {
    throw new Error(`/ping status ${ping.status}`);
  }

  const healthBare = await fetch(`${ready.baseUrl}/health`);
  if (healthBare.status !== 401) {
    throw new Error(`/health without Bearer expected 401, got ${healthBare.status}`);
  }

  const health = await fetch(`${ready.baseUrl}/health`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!health.ok) {
    throw new Error(`/health status ${health.status}`);
  }
  const healthBody = await health.json();
  if (!healthBody?.healthy) {
    throw new Error(`/health body ${JSON.stringify(healthBody)}`);
  }

  const exit = await supervised.stop();
  if (exit.code !== 0 && exit.signal !== "SIGTERM") {
    throw new Error(
      `expected clean shutdown on stdin EOF, got code=${exit.code} signal=${exit.signal}`,
    );
  }

  console.log(
    "OK: supervised host READY → /ping + /health (in-memory Bearer) healthy → clean stdin EOF exit",
  );
} catch (error) {
  if (supervised) {
    try {
      supervised.child.kill("SIGKILL");
    } catch {
      // gone
    }
  }
  fail(error instanceof Error ? error.message : error);
} finally {
  rmSync(rootTmp, { recursive: true, force: true });
}
