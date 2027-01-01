import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AlreadyLockedError,
  acquireServiceLock,
  serviceLockPath,
} from "./service-lock.js";

describe("service-lock", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("acquire creates an empty 0-byte OS lock; second acquire fails loudly", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-service-lock-"));
    dirs.push(dir);
    const lockPath = serviceLockPath(dir);

    const guard = acquireServiceLock(dir);
    expect(existsSync(lockPath)).toBe(true);
    expect(statSync(lockPath).size).toBe(0);
    expect(readFileSync(lockPath, "utf8")).toBe("");

    expect(() => acquireServiceLock(dir)).toThrow(AlreadyLockedError);

    guard.release();

    const again = acquireServiceLock(dir);
    expect(statSync(lockPath).size).toBe(0);
    again.release();
  });

  it("acquire truncates legacy plain-text lock file to 0 bytes", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-service-lock-legacy-"));
    dirs.push(dir);
    const lockPath = serviceLockPath(dir);
    writeFileSync(
      lockPath,
      "COLLECTOR_SERVICE_LOCK_V1\nservice_pid=999999\nsupervisor_pid=999998\n",
      "utf8",
    );

    const guard = acquireServiceLock(dir);
    expect(statSync(lockPath).size).toBe(0);
    expect(readFileSync(lockPath, "utf8")).toBe("");
    guard.release();
  });
});
