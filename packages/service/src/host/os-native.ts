/**
 * Native OS primitives loader (`host_os_native.node`, #1015).
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type HostOsNative = {
  setNonDumpable(): void;
  tryLockExclusive(fd: number): boolean;
  unlockFile(fd: number): void;
  tryLockExclusivePath?(path: string): number;
  unlockPathHandle?(handle: number): void;
  isPipeClientSameUser(fd: number): boolean;
};

let cached: HostOsNative | null = null;

function resolveAddonPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "host_os_native.node"),
    join(here, "../../dist/host/host_os_native.node"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Missing host_os_native.node (looked in: ${candidates.join(", ")})`,
  );
}

export function loadHostOsNative(): HostOsNative {
  if (cached) {
    return cached;
  }
  const require = createRequire(import.meta.url);
  cached = require(resolveAddonPath()) as HostOsNative;
  return cached;
}

export function setProcessNonDumpable(): void {
  loadHostOsNative().setNonDumpable();
}
