#!/usr/bin/env node
/**
 * CLI entry for Collector service domain host (#151/#152/#237/#554/#1015).
 *
 * Usage:
 *   node packages/service/dist/host/cli.js serve --data-dir <dir> [--config-dir <dir>] [--port 1421] [--host 127.0.0.1]
 *
 * Security (#1015):
 * - Calls prctl(PR_SET_DUMPABLE, 0) on Linux at startup.
 * - Requires parent supervisor handshake on stdin (`COLLECTOR_SUPERVISOR_HANDSHAKE {...}\n`).
 * - Shuts down cleanly when parent closes stdin pipe (EOF) or on SIGINT/SIGTERM.
 */

import { setProcessNonDumpable } from "./os-native.js";
import {
  DEFAULT_SERVICE_HOST_PORT,
  formatServiceHostReadyLine,
  resolveServiceHostListenPort,
  startServiceHost,
} from "./service-host.js";
import { AlreadyLockedError, acquireServiceLock } from "./service-lock.js";

const HANDSHAKE_PREFIX = "COLLECTOR_SUPERVISOR_HANDSHAKE ";
const HANDSHAKE_TIMEOUT_MS = 5_000;

function usage(): never {
  console.error(
    `Usage: collector-service serve --data-dir <path> [--config-dir <path>] [--port ${DEFAULT_SERVICE_HOST_PORT}] [--host 127.0.0.1]`,
  );
  process.exit(2);
}

function readArg(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  if (idx < 0) {
    return undefined;
  }
  return argv[idx + 1];
}

function readSupervisorHandshake(
  stdin: NodeJS.ReadStream,
): Promise<{ token: string; onParentClose: (cb: () => void) => void }> {
  if (stdin.isTTY) {
    return Promise.reject(
      new Error("collector-service: parent supervisor handshake required"),
    );
  }

  return new Promise((resolve, reject) => {
    let buffer = "";
    let settled = false;
    let onCloseCallback: (() => void) | null = null;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("collector-service: timed out waiting for supervisor handshake"));
      }
    }, HANDSHAKE_TIMEOUT_MS);

    const onData = (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const newlineIdx = buffer.indexOf("\n");
      if (newlineIdx < 0) {
        if (buffer.length > 8192) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(new Error("collector-service: supervisor handshake line too long"));
        }
        return;
      }
      const line = buffer.slice(0, newlineIdx).trim();
      settled = true;
      clearTimeout(timer);
      stdin.off("data", onData);
      stdin.off("error", onError);
      try {
        if (!line.startsWith(HANDSHAKE_PREFIX)) {
          throw new Error("collector-service: invalid supervisor handshake prefix");
        }
        const parsed = JSON.parse(line.slice(HANDSHAKE_PREFIX.length)) as {
          version?: unknown;
          token?: unknown;
        };
        if (
          parsed.version !== 1 ||
          typeof parsed.token !== "string" ||
          parsed.token.trim().length < 16
        ) {
          throw new Error("collector-service: invalid supervisor handshake payload");
        }
        resolve({
          token: parsed.token.trim(),
          onParentClose: (cb: () => void) => {
            if (stdin.destroyed || stdin.readableEnded) {
              cb();
              return;
            }
            onCloseCallback = cb;
          },
        });
      } catch (error) {
        cleanup();
        reject(error);
      }
    };

    const onEnd = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error("collector-service: parent supervisor handshake required"));
        return;
      }
      onCloseCallback?.();
    };

    const onError = (error: Error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(error);
      }
    };

    function cleanup() {
      stdin.off("data", onData);
      stdin.off("end", onEnd);
      stdin.off("close", onEnd);
      stdin.off("error", onError);
    }

    stdin.on("data", onData);
    stdin.on("end", onEnd);
    stdin.on("close", onEnd);
    stdin.on("error", onError);
    stdin.resume();
  });
}

async function main(argv: string[]): Promise<void> {
  const trace = process.env.COLLECTOR_SMOKE_TRACE === "1"
    ? (step: string) => console.error(`[smoke-trace] ${step}`)
    : () => {};

  trace("start");
  setProcessNonDumpable();
  trace("nonDumpable ok");

  const [command, ...rest] = argv;
  if (command !== "serve") {
    usage();
  }

  if (rest.includes("--ipc-path") || rest.includes("--no-ipc")) {
    console.error(
      "collector-service: --ipc-path / --no-ipc removed; host is HTTP-only",
    );
    process.exit(2);
  }

  if (rest.includes("--ui-dir")) {
    console.error(
      "collector-service: --ui-dir removed; UI is served by the Tauri shell",
    );
    process.exit(2);
  }

  const dataDir = readArg(rest, "--data-dir");
  if (!dataDir) {
    usage();
  }
  const configDir = readArg(rest, "--config-dir");

  const portRaw = readArg(rest, "--port");
  const host = readArg(rest, "--host") ?? "127.0.0.1";
  const port =
    portRaw === undefined
      ? resolveServiceHostListenPort()
      : Number(portRaw);
  if (!Number.isInteger(port) || port < 0) {
    console.error("Invalid --port");
    process.exit(2);
  }

  let handshake: { token: string; onParentClose: (cb: () => void) => void };
  try {
    handshake = await readSupervisorHandshake(process.stdin);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : String(error),
    );
    process.exit(2);
  }
  trace("handshake ok");

  let lock;
  try {
    lock = acquireServiceLock(dataDir);
  } catch (error) {
    if (error instanceof AlreadyLockedError) {
      console.error("collector-service: lock already held by running host");
      process.exit(3);
    }
    throw error;
  }
  trace("lock ok");

  const releaseLock = () => {
    lock.release();
  };
  process.on("exit", releaseLock);

  let shuttingDown = false;
  const finishExit = (code: number) => {
    process.off("exit", releaseLock);
    lock.release();
    process.exit(code);
  };

  trace("starting service host");
  const service = await startServiceHost({
    dataDir,
    ...(configDir === undefined ? {} : { configDir }),
    host,
    port,
    token: handshake.token,
  });
  trace("service host started");
  console.log(formatServiceHostReadyLine(service));

  const shutdown = async (reason: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.error(`[collector-service] shutting down (${reason})`);
    await service.close();
    finishExit(0);
  };

  handshake.onParentClose(() => {
    void shutdown("supervisor-eof");
  });

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(
    "[collector-service] fatal:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
