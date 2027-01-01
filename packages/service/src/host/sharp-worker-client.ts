/**
 * Out-of-process sharp supervisor client (#1016).
 *
 * Runs all image decode/resize/metadata work in a bounded pool of disposable OS
 * child processes (`node-sharp-worker.mjs`), with at most one in-flight
 * operation per worker process. A native crash (SIGSEGV, SIGABRT, GLib abort)
 * or timeout in one file only terminates that worker and rejects only that
 * request — concurrent requests on other workers continue unaffected.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveServiceHostDir } from "./node-cover.js";

export const DEFAULT_SHARP_OP_TIMEOUT_MS = 15_000;
export const DEFAULT_SHARP_MAX_WORKERS = 4;
const CLOSE_SIGTERM_GRACE_MS = 1_000;
const CLOSE_SIGKILL_GRACE_MS = 500;

export class ImageDecodeError extends Error {
  readonly reason: "decode_failed" | "worker_crashed" | "worker_timeout";

  constructor(
    message: string,
    options?: {
      reason?: "decode_failed" | "worker_crashed" | "worker_timeout";
      cause?: unknown;
    },
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "ImageDecodeError";
    this.reason = options?.reason ?? "decode_failed";
  }
}

export function isImageDecodeError(error: unknown): error is ImageDecodeError {
  return error instanceof ImageDecodeError;
}

/**
 * True only when the decoder deterministically rejected the file format or
 * payload (unsupported format, corrupt header, pixel limit). Transient worker
 * crashes and timeouts return false so callers do not treat healthy files as
 * permanently undecodable (#1016).
 */
export function isDeterministicImageDecodeError(
  error: unknown,
): error is ImageDecodeError {
  return isImageDecodeError(error) && error.reason === "decode_failed";
}

type WorkerErrorPayload = {
  message: string;
  name: string;
  code?: string;
  isDecodeError?: boolean;
  stack?: string;
};

type WorkerResponse =
  | { id: number; ok: true; result?: unknown }
  | { id: number; ok: false; error: WorkerErrorPayload };

type PendingOp = {
  id: number;
  payload: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

type WorkerSlot = {
  proc: ChildProcess;
  stderrTail: string;
  activeOp: PendingOp | null;
};

const STRIP_DESKTOP_ENV_KEYS = [
  "GIO_MODULE_DIR",
  "GIO_EXTRA_MODULES",
  "GDK_PIXBUF_MODULE_FILE",
  "GDK_PIXBUF_MODULEDIR",
] as const;

function isEphemeralAppImageLibEntry(entry: string): boolean {
  return (
    entry.includes("/.mount_") || entry.includes("/appimage_extracted_")
  );
}

/**
 * Strip GTK / AppImage loader variables that can cause vendored libvips/glib/rsvg
 * inside sharp to dlopen incompatible host/AppImage shared modules (#1016).
 */
export function sanitizedSharpWorkerEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of STRIP_DESKTOP_ENV_KEYS) {
    delete env[key];
  }
  const ldPath = env.LD_LIBRARY_PATH;
  if (typeof ldPath === "string" && ldPath.length > 0) {
    const filtered = ldPath
      .split(":")
      .filter(
        (segment) =>
          segment.length > 0 && !isEphemeralAppImageLibEntry(segment),
      );
    if (filtered.length > 0) {
      env.LD_LIBRARY_PATH = filtered.join(":");
    } else {
      delete env.LD_LIBRARY_PATH;
    }
  }
  return env;
}

/**
 * Resolve `node-sharp-worker.mjs` next to the host module / packaged cli.js.
 */
export function resolveNodeSharpWorkerPath(input: {
  metaUrl?: string;
  argv1?: string | undefined;
  execPath?: string;
}): string {
  const dir = resolveServiceHostDir({
    metaUrl: input.metaUrl,
    argv1: input.argv1,
    execPath: input.execPath ?? process.execPath,
  });
  const path = join(dir, "node-sharp-worker.mjs");
  if (!existsSync(path)) {
    throw new Error(
      `Sharp worker script not found at ${path}. Build must copy node-sharp-worker.mjs next to cli.js / dist/host.`,
    );
  }
  return path;
}

function reconstructError(payload: WorkerErrorPayload): Error {
  const message =
    typeof payload?.message === "string"
      ? payload.message
      : "Unknown sharp worker error";
  if (payload?.isDecodeError) {
    const err = new ImageDecodeError(message, { reason: "decode_failed" });
    if (typeof payload.stack === "string") {
      err.stack = payload.stack;
    }
    return err;
  }
  const err = new Error(message) as NodeJS.ErrnoException;
  if (typeof payload?.name === "string") {
    err.name = payload.name;
  }
  if (typeof payload?.code === "string") {
    err.code = payload.code;
  }
  if (typeof payload?.stack === "string") {
    err.stack = payload.stack;
  }
  return err;
}

export type SharpCoverResult = {
  data: Uint8Array;
  width: number;
  height: number;
};

export type SharpMetadataResult = {
  format: string | null;
  width: number | null;
  height: number | null;
};

function coverFromWorker(raw: {
  dataBase64: string;
  width: number;
  height: number;
}): SharpCoverResult {
  return {
    data: new Uint8Array(Buffer.from(raw.dataBase64, "base64")),
    width: raw.width,
    height: raw.height,
  };
}

export interface SharpWorkerClient {
  coverFromBuffer(input: {
    data: Uint8Array;
    maxEdge: number;
    quality: number;
  }): Promise<SharpCoverResult>;
  coverFromPath(input: {
    sourcePath: string;
    maxEdge: number;
    quality: number;
  }): Promise<SharpCoverResult>;
  deriveWebp(input: {
    sourcePath: string;
    width: number;
    quality: number;
  }): Promise<Buffer>;
  readMetadata(sourcePath: string): Promise<SharpMetadataResult>;
  close(): Promise<void>;
}

export interface SharpWorkerClientOptions {
  workerPath?: string;
  execPath?: string;
  opTimeoutMs?: number;
  maxWorkers?: number;
}

function isSlotAlive(slot: WorkerSlot): boolean {
  return (
    slot.proc.connected &&
    slot.proc.exitCode === null &&
    slot.proc.signalCode === null
  );
}

function terminateProcGracefully(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    let sigkillTimer: ReturnType<typeof setTimeout> | null = null;
    let finalTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      if (sigkillTimer) {
        clearTimeout(sigkillTimer);
      }
      if (finalTimer) {
        clearTimeout(finalTimer);
      }
      resolve();
    };

    proc.once("exit", finish);
    // Re-check after subscribing to "exit" to close the race where proc exited
    // between the initial check and listener registration (#1016).
    if (proc.exitCode !== null || proc.signalCode !== null) {
      proc.off("exit", finish);
      finish();
      return;
    }

    sigkillTimer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // already exited
      }
      finalTimer = setTimeout(() => {
        proc.off("exit", finish);
        finish();
      }, CLOSE_SIGKILL_GRACE_MS);
    }, CLOSE_SIGTERM_GRACE_MS);

    try {
      if (proc.connected) {
        proc.disconnect();
      }
      proc.kill("SIGTERM");
    } catch {
      proc.off("exit", finish);
      finish();
    }
  });
}

export function createSharpWorkerClient(
  options: SharpWorkerClientOptions = {},
): SharpWorkerClient {
  const opTimeoutMs = options.opTimeoutMs ?? DEFAULT_SHARP_OP_TIMEOUT_MS;
  const maxWorkers = Math.max(1, options.maxWorkers ?? DEFAULT_SHARP_MAX_WORKERS);
  const slots = new Set<WorkerSlot>();
  const waitQueue: PendingOp[] = [];
  let nextId = 1;
  let closing = false;

  function updateRefState(slot: WorkerSlot): void {
    if (slot.activeOp !== null) {
      slot.proc.ref();
      slot.proc.channel?.ref();
    } else {
      slot.proc.unref();
      slot.proc.channel?.unref();
    }
  }

  function settleSlotOp(
    slot: WorkerSlot,
    outcome: { ok: true; value: unknown } | { ok: false; error: Error },
  ): void {
    const op = slot.activeOp;
    if (!op) {
      return;
    }
    slot.activeOp = null;
    if (op.timer) {
      clearTimeout(op.timer);
      op.timer = null;
    }
    updateRefState(slot);
    if (outcome.ok) {
      op.resolve(outcome.value);
    } else {
      op.reject(outcome.error);
    }
  }

  function killSlot(slot: WorkerSlot): void {
    slots.delete(slot);
    try {
      if (slot.proc.connected) {
        slot.proc.disconnect();
      }
    } catch {
      // ignore disconnect errors during forced teardown
    }
    try {
      slot.proc.kill("SIGKILL");
    } catch {
      // already exited
    }
  }

  function spawnSlot(): WorkerSlot {
    const workerPath =
      options.workerPath ??
      resolveNodeSharpWorkerPath({
        metaUrl: import.meta.url,
        argv1: process.argv[1],
        execPath: options.execPath ?? process.execPath,
      });
    const execPath = options.execPath ?? process.execPath;

    const proc = spawn(execPath, [workerPath], {
      cwd: dirname(workerPath),
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      env: sanitizedSharpWorkerEnv(process.env),
    });

    const slot: WorkerSlot = {
      proc,
      stderrTail: "",
      activeOp: null,
    };
    slots.add(slot);

    proc.stderr?.setEncoding("utf8");
    proc.stderr?.on("data", (chunk: string) => {
      slot.stderrTail = (slot.stderrTail + chunk).slice(-2048);
    });

    proc.on("message", (raw: unknown) => {
      if (!slots.has(slot)) {
        return;
      }
      const msg = raw as WorkerResponse;
      if (typeof msg?.id !== "number") {
        return;
      }
      if (!slot.activeOp || slot.activeOp.id !== msg.id) {
        return;
      }
      settleSlotOp(
        slot,
        msg.ok
          ? { ok: true, value: msg.result }
          : { ok: false, error: reconstructError(msg.error) },
      );
      drainQueue();
    });

    proc.on("error", (err) => {
      if (!slots.has(slot)) {
        return;
      }
      slots.delete(slot);
      settleSlotOp(slot, {
        ok: false,
        error: new ImageDecodeError(
          `Sharp worker process error: ${err.message}`,
          { reason: "worker_crashed", cause: err },
        ),
      });
      drainQueue();
    });

    proc.on("exit", (code, signal) => {
      if (!slots.has(slot)) {
        return;
      }
      slots.delete(slot);
      if (slot.activeOp !== null) {
        const detail = slot.stderrTail.trim();
        const suffix = detail ? `: ${detail}` : "";
        console.error("[sharp-worker] exited with in-flight decode", {
          code,
          signal,
          ...(detail ? { stderr: detail } : {}),
        });
        settleSlotOp(slot, {
          ok: false,
          error: new ImageDecodeError(
            `Image decoder worker exited (code=${String(code)}, signal=${String(signal)})${suffix}`,
            { reason: "worker_crashed" },
          ),
        });
      }
      drainQueue();
    });

    updateRefState(slot);
    return slot;
  }

  function acquireIdleSlot(): WorkerSlot | null {
    for (const slot of slots) {
      if (slot.activeOp !== null) {
        continue;
      }
      if (!isSlotAlive(slot)) {
        slots.delete(slot);
        continue;
      }
      return slot;
    }
    if (slots.size < maxWorkers) {
      return spawnSlot();
    }
    return null;
  }

  function dispatchToSlot(slot: WorkerSlot, op: PendingOp): void {
    slot.activeOp = op;
    op.timer = setTimeout(() => {
      if (slot.activeOp !== op) {
        return;
      }
      console.error("[sharp-worker] decode timed out; killing worker", {
        op: op.payload.op,
        opTimeoutMs,
      });
      killSlot(slot);
      settleSlotOp(slot, {
        ok: false,
        error: new ImageDecodeError(
          `Image decode timed out after ${opTimeoutMs}ms (${String(op.payload.op)})`,
          { reason: "worker_timeout" },
        ),
      });
      drainQueue();
    }, opTimeoutMs);

    updateRefState(slot);

    slot.proc.send({ id: op.id, ...op.payload }, (sendErr) => {
      if (!sendErr) {
        return;
      }
      if (slot.activeOp !== op) {
        return;
      }
      killSlot(slot);
      settleSlotOp(slot, {
        ok: false,
        error: new ImageDecodeError(
          `Failed to send request to sharp worker: ${sendErr.message}`,
          { reason: "worker_crashed", cause: sendErr },
        ),
      });
      drainQueue();
    });
  }

  function drainQueue(): void {
    if (closing) {
      return;
    }
    while (waitQueue.length > 0) {
      let slot: WorkerSlot | null;
      try {
        slot = acquireIdleSlot();
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        while (waitQueue.length > 0) {
          const queued = waitQueue.shift()!;
          queued.reject(error);
        }
        return;
      }
      if (!slot) {
        return;
      }
      const next = waitQueue.shift()!;
      dispatchToSlot(slot, next);
    }
  }

  function call<T>(payload: Record<string, unknown>): Promise<T> {
    if (closing) {
      return Promise.reject(new Error("Sharp worker client is closed"));
    }
    return new Promise<T>((resolve, reject) => {
      waitQueue.push({
        id: nextId++,
        payload,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer: null,
      });
      drainQueue();
    });
  }

  return {
    async coverFromBuffer(input) {
      const raw = await call<{
        dataBase64: string;
        width: number;
        height: number;
      }>({
        op: "coverFromBuffer",
        dataBase64: Buffer.from(input.data).toString("base64"),
        maxEdge: input.maxEdge,
        quality: input.quality,
      });
      return coverFromWorker(raw);
    },

    async coverFromPath(input) {
      const raw = await call<{
        dataBase64: string;
        width: number;
        height: number;
      }>({
        op: "coverFromPath",
        sourcePath: input.sourcePath,
        maxEdge: input.maxEdge,
        quality: input.quality,
      });
      return coverFromWorker(raw);
    },

    async deriveWebp(input) {
      const raw = await call<{ dataBase64: string }>({
        op: "deriveWebp",
        sourcePath: input.sourcePath,
        width: input.width,
        quality: input.quality,
      });
      return Buffer.from(raw.dataBase64, "base64");
    },

    async readMetadata(sourcePath) {
      return call<SharpMetadataResult>({
        op: "metadata",
        sourcePath,
      });
    },

    async close() {
      closing = true;
      const closeError = new Error("Sharp worker client closed");
      while (waitQueue.length > 0) {
        waitQueue.shift()!.reject(closeError);
      }
      const activeSlots = [...slots];
      slots.clear();
      for (const slot of activeSlots) {
        settleSlotOp(slot, { ok: false, error: closeError });
      }
      await Promise.all(
        activeSlots.map((slot) => terminateProcGracefully(slot.proc)),
      );
    },
  };
}

let defaultSharpWorkerClient: SharpWorkerClient | null = null;

export function getDefaultSharpWorkerClient(): SharpWorkerClient {
  if (!defaultSharpWorkerClient) {
    defaultSharpWorkerClient = createSharpWorkerClient();
  }
  return defaultSharpWorkerClient;
}

export async function closeDefaultSharpWorkerClient(): Promise<void> {
  const client = defaultSharpWorkerClient;
  defaultSharpWorkerClient = null;
  if (client) {
    await client.close();
  }
}
