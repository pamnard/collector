/**
 * Supervised domain-host launcher for smokes and verification scripts (#1015).
 * Sends the ephemeral handshake token over stdin pipe and isolates agent IPC.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { waitForServiceReady } from "./wait-for-service-ready.mjs";

const HANDSHAKE_PREFIX = "COLLECTOR_SUPERVISOR_HANDSHAKE ";

export function generateEphemeralToken() {
  return randomBytes(32).toString("hex");
}

export function writeSupervisorHandshake(child, token) {
  const line = `${HANDSHAKE_PREFIX}${JSON.stringify({ version: 1, token })}\n`;
  child.stdin.write(line);
}

export function waitForExit(child) {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", reject);
  });
}

export async function spawnSupervisedHost({
  execPath = process.execPath,
  cliPath,
  dataDir,
  configDir,
  agentIpcPath,
  cwd,
  env = process.env,
  timeoutMs = 30_000,
  echoStdout = false,
}) {
  const token = generateEphemeralToken();
  const args = [cliPath, "serve", "--data-dir", dataDir];
  if (configDir) {
    args.push("--config-dir", configDir);
  }
  args.push("--port", "0");

  const nextEnv = { ...env };
  if (agentIpcPath) {
    nextEnv.COLLECTOR_TEST_AGENT_IPC_PATH = agentIpcPath;
  }

  const child = spawn(execPath, args, {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    env: nextEnv,
  });

  writeSupervisorHandshake(child, token);

  const ready = await waitForServiceReady(child, { timeoutMs, echoStdout });
  return {
    child,
    ready,
    token,
    agentIpcPath: agentIpcPath ?? null,
    async stop() {
      try {
        child.stdin.end();
      } catch {
        // already closed
      }
      const exitPromise = waitForExit(child);
      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // gone
        }
      }, 3_000);
      const result = await exitPromise;
      clearTimeout(timer);
      return result;
    },
  };
}
