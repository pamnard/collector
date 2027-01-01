/**
 * Dedicated local IPC endpoint resolution for `collector-mcp` and `collector-cli` (#1015).
 *
 * - Linux: `$XDG_RUNTIME_DIR/com.collector.app/agent.sock` (fallback `/tmp/com.collector.app-<uid>/agent.sock`)
 * - macOS: `/tmp/com.collector.app-<uid>/agent.sock` (short path for sun_path limit)
 * - Windows: `\\.\pipe\com.collector.app-<user>-agent`
 */

import {
  chmodSync,
  lstatSync,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { createConnection } from "node:net";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";

/** Internal test/smoke harness override (not exposed as a CLI/MCP flag). */
export const TEST_AGENT_IPC_PATH_ENV = "COLLECTOR_TEST_AGENT_IPC_PATH";

const SOCKET_APP_DIR = "com.collector.app";
const SOCKET_FILENAME = "agent.sock";

export type ResolveAgentIpcPathOptions = {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  uid?: number;
  username?: string;
};

export function isNamedPipePath(ipcPath: string): boolean {
  return ipcPath.startsWith("\\\\.\\pipe\\");
}

function resolveUid(explicitUid?: number): number {
  if (explicitUid !== undefined) {
    return explicitUid;
  }
  return typeof process.getuid === "function" ? process.getuid() : 0;
}

function sanitizePipeUser(raw: string | undefined): string {
  const cleaned = (raw ?? "").replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned.length > 0 ? cleaned : "user";
}

export function resolveAgentIpcPath(
  options: ResolveAgentIpcPathOptions = {},
): string {
  const env = options.env ?? process.env;
  const override = env[TEST_AGENT_IPC_PATH_ENV]?.trim();
  if (override) {
    return override;
  }

  const platform = options.platform ?? process.platform;
  if (platform === "win32") {
    const rawUser =
      options.username ??
      env.USERNAME ??
      (() => {
        try {
          return userInfo().username;
        } catch {
          return "user";
        }
      })();
    return `\\\\.\\pipe\\${SOCKET_APP_DIR}-${sanitizePipeUser(rawUser)}-agent`;
  }

  if (platform === "linux") {
    const xdgRuntime = env.XDG_RUNTIME_DIR?.trim();
    if (xdgRuntime) {
      return join(xdgRuntime, SOCKET_APP_DIR, SOCKET_FILENAME);
    }
  }

  const uid = resolveUid(options.uid);
  return join("/tmp", `${SOCKET_APP_DIR}-${uid}`, SOCKET_FILENAME);
}

async function isIpcEndpointAlive(ipcPath: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(ipcPath);
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      fn();
    };
    socket.setTimeout(300, () => {
      // Timed out waiting for accept — treat as live/busy to avoid stealing.
      done(() => resolve(true));
    });
    socket.once("connect", () => {
      done(() => resolve(true));
    });
    socket.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
        done(() => resolve(false));
        return;
      }
      done(() => reject(err));
    });
  });
}

/**
 * Prepare a 0700 owner-only parent directory and remove any stale socket file
 * before binding the scoped agent IPC server. Refuses to unlink a live endpoint.
 */
export async function ensureAgentIpcServerEndpoint(ipcPath: string): Promise<void> {
  if (isNamedPipePath(ipcPath)) {
    if (await isIpcEndpointAlive(ipcPath)) {
      throw new Error(
        "Agent IPC endpoint is already in use by another running Collector instance",
      );
    }
    return;
  }

  const dir = dirname(ipcPath);
  let dirExists = false;
  try {
    const preStat = lstatSync(dir);
    dirExists = true;
    if (preStat.isSymbolicLink() || !preStat.isDirectory()) {
      throw new Error(`Agent IPC directory is not a regular directory: ${dir}`);
    }
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
  }
  if (!dirExists) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  const dirStat = lstatSync(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`Agent IPC directory is not a regular directory: ${dir}`);
  }
  if (typeof process.getuid === "function" && dirStat.uid !== process.getuid()) {
    throw new Error(`Agent IPC directory has unexpected owner: ${dir}`);
  }
  chmodSync(dir, 0o700);

  let existingStat: ReturnType<typeof lstatSync> | null = null;
  try {
    existingStat = lstatSync(ipcPath);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
  }

  if (existingStat) {
    if (!existingStat.isSocket()) {
      throw new Error(`Refusing to remove non-socket at agent IPC path: ${ipcPath}`);
    }
    if (await isIpcEndpointAlive(ipcPath)) {
      throw new Error(
        "Agent IPC endpoint is already in use by another running Collector instance",
      );
    }
    unlinkSync(ipcPath);
  }
}

export function tightenAgentIpcSocketPermissions(ipcPath: string): void {
  if (isNamedPipePath(ipcPath)) {
    return;
  }
  chmodSync(ipcPath, 0o600);
}

export function cleanupAgentIpcServerEndpoint(ipcPath: string): void {
  if (isNamedPipePath(ipcPath)) {
    return;
  }
  try {
    unlinkSync(ipcPath);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
  }
}
