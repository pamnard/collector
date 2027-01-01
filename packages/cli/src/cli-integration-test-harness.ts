import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import {
  startServiceHost,
  TEST_AGENT_IPC_PATH_ENV,
  type ServiceHost,
} from "@collector/service/host";

/** Shared CLI argv for live host integration suites (#922 / #1015). */
export function cliArgs(
  _host: { baseUrl?: string },
  _dataDir: string,
  ...rest: string[]
): string[] {
  return rest;
}

/** Temp dataDir + isolated agent IPC registry cleaned in afterEach. */
export function useTempDataDirs(): {
  track: (dir: string) => string;
  mktemp: (prefix: string) => string;
  startHost: (prefix?: string) => Promise<{ host: ServiceHost; dataDir: string }>;
} {
  const dirs: string[] = [];
  const prevIpc = process.env[TEST_AGENT_IPC_PATH_ENV];

  afterEach(() => {
    if (prevIpc === undefined) {
      delete process.env[TEST_AGENT_IPC_PATH_ENV];
    } else {
      process.env[TEST_AGENT_IPC_PATH_ENV] = prevIpc;
    }
    while (dirs.length > 0) {
      const dir = dirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const mktemp = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  };

  return {
    track(dir: string): string {
      dirs.push(dir);
      return dir;
    },
    mktemp,
    async startHost(prefix = "collector-cli-"): Promise<{
      host: ServiceHost;
      dataDir: string;
    }> {
      const dataDir = mktemp(prefix);
      const ipcDir = mktemp("collector-cli-ipc-");
      const sockPath =
        process.platform === "win32"
          ? `\\\\.\\pipe\\collector-cli-it-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
          : join(ipcDir, "agent.sock");
      process.env[TEST_AGENT_IPC_PATH_ENV] = sockPath;
      const host = await startServiceHost({
        dataDir,
        host: "127.0.0.1",
        port: 0,
        agentIpcPath: sockPath,
      });
      return { host, dataDir };
    },
  };
}
