/**
 * Sole-writer OS descriptor lock for the domain host (#554 / #1015).
 *
 * Uses an empty 0-byte lockfile backed by an exclusive OS file lock (flock on
 * Unix / LockFileEx on Windows). Does not unlink the lockfile on Unix release
 * so concurrent contenders never race across different inodes.
 */

import {
  closeSync,
  constants,
  ftruncateSync,
  mkdirSync,
  openSync,
} from "node:fs";
import { join } from "node:path";
import { loadHostOsNative } from "./os-native.js";

export const SERVICE_LOCK_FILENAME = "collector-service.lock";

export class AlreadyLockedError extends Error {
  constructor() {
    super("service lock already held by another running host");
    this.name = "AlreadyLockedError";
  }
}

export function serviceLockPath(dataDir: string): string {
  return join(dataDir, SERVICE_LOCK_FILENAME);
}

export type ServiceLockGuard = {
  dataDir: string;
  release: () => void;
};

/**
 * Acquire sole-writer OS lock on `{dataDir}/collector-service.lock`.
 * Throws {@link AlreadyLockedError} if another live process holds the lock.
 */
export function acquireServiceLock(dataDir: string): ServiceLockGuard {
  mkdirSync(dataDir, { recursive: true });
  const path = serviceLockPath(dataDir);
  const native = loadHostOsNative();

  if (
    process.platform === "win32" &&
    typeof native.tryLockExclusivePath === "function" &&
    typeof native.unlockPathHandle === "function"
  ) {
    const handle = native.tryLockExclusivePath(path);
    if (handle === 0) {
      throw new AlreadyLockedError();
    }
    let released = false;
    return {
      dataDir,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        native.unlockPathHandle!(handle);
      },
    };
  }

  const flags = constants.O_CREAT | constants.O_RDWR;

  const fd = openSync(path, flags, 0o600);
  let keepOpen = false;
  try {
    if (!native.tryLockExclusive(fd)) {
      throw new AlreadyLockedError();
    }
    ftruncateSync(fd, 0);
    keepOpen = true;

    let released = false;
    return {
      dataDir,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        try {
          native.unlockFile(fd);
        } finally {
          closeSync(fd);
        }
      },
    };
  } finally {
    if (!keepOpen) {
      closeSync(fd);
    }
  }
}
