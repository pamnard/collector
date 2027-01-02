/**
 * Background installer for the embedding model. Runs outside the job queue:
 * a slow download has no total deadline, only a stall timeout per request.
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  EMBEDDING_MODEL_MANIFEST,
  type EmbeddingModelFile,
  type EmbeddingModelManifest,
} from "./embedding-model-manifest.js";

export const EMBEDDING_MODEL_STALL_TIMEOUT_MS = 60_000;
/** Four pauses → at most five attempts per file. */
export const EMBEDDING_MODEL_RETRY_DELAYS_MS: readonly number[] = [
  10_000, 30_000, 120_000, 300_000,
];
const HUGGING_FACE_BASE_URL = "https://huggingface.co";
const READY_MARKER = ".collector-model-verified.json";

export type EmbeddingModelState =
  | { status: "absent" }
  | { status: "downloading" }
  | { status: "ready" }
  | { status: "failed"; error: Error };

export interface EmbeddingModelManager {
  getState(): EmbeddingModelState;
  isReady(): boolean;
  /** Absolute path of the verified model directory; throws unless ready. */
  requireModelDir(): string;
  /**
   * Resolves once the cheap on-disk check is done. Verification of an
   * unmarked cache and any download continue in the background.
   */
  start(): Promise<void>;
  /** Called once when a background install reaches `ready`. */
  onReady(listener: () => void): void;
  /** Abort in-flight work and wait until partial files are closed. */
  stop(): Promise<void>;
}

export type EmbeddingModelManagerOptions = {
  cacheDir: string;
  manifest?: EmbeddingModelManifest;
  baseUrl?: string;
  stallTimeoutMs?: number;
  retryDelaysMs?: readonly number[];
};

class TransientDownloadError extends Error {}

class StoppedError extends Error {}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function describeError(error: Error): string {
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    return `${error.message}: ${describeError(cause)}`;
  }
  return error.message;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

async function fileSize(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

async function readIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function validateManifest(manifest: EmbeddingModelManifest): void {
  if (!manifest.modelId || !manifest.revision || manifest.files.length === 0) {
    throw new Error("embedding model manifest is incomplete");
  }
  for (const file of manifest.files) {
    if (
      !file.path ||
      file.path.split("/").some((part) => part === "" || part === "..") ||
      !Number.isSafeInteger(file.size) ||
      file.size <= 0 ||
      !/^[0-9a-f]{64}$/.test(file.sha256)
    ) {
      throw new Error(`invalid embedding model manifest entry: ${file.path}`);
    }
  }
}

export function createEmbeddingModelManager(
  options: EmbeddingModelManagerOptions,
): EmbeddingModelManager {
  if (!options.cacheDir.trim()) {
    throw new Error("embedding model manager requires a non-empty cacheDir");
  }
  const manifest = options.manifest ?? EMBEDDING_MODEL_MANIFEST;
  validateManifest(manifest);
  const baseUrl = options.baseUrl ?? HUGGING_FACE_BASE_URL;
  const stallTimeoutMs =
    options.stallTimeoutMs ?? EMBEDDING_MODEL_STALL_TIMEOUT_MS;
  const retryDelaysMs =
    options.retryDelaysMs ?? EMBEDDING_MODEL_RETRY_DELAYS_MS;
  const maxAttempts = retryDelaysMs.length + 1;

  const modelDir = resolve(
    options.cacheDir,
    ...manifest.modelId.split("/"),
    manifest.revision,
  );
  const markerPath = join(modelDir, READY_MARKER);
  const markerBody = JSON.stringify(manifest);
  const localPath = (file: EmbeddingModelFile) =>
    join(modelDir, ...file.path.split("/"));

  let state: EmbeddingModelState = { status: "absent" };
  let started = false;
  let install: Promise<void> | null = null;
  const listeners: Array<() => void> = [];
  const stopController = new AbortController();
  const progress = { file: null as string | null, offset: 0, attempt: 0 };

  const context = () => ({
    modelId: manifest.modelId,
    revision: manifest.revision,
    ...progress,
  });

  function transition(next: EmbeddingModelState): void {
    const allowed =
      (state.status === "absent" &&
        (next.status === "downloading" ||
          next.status === "ready" ||
          next.status === "failed")) ||
      (state.status === "downloading" &&
        (next.status === "ready" || next.status === "failed"));
    if (!allowed) {
      throw new Error(
        `invalid embedding model transition ${state.status} → ${next.status}`,
      );
    }
    state = next;
  }

  function throwIfStopped(): void {
    if (stopController.signal.aborted) {
      throw new StoppedError("embedding model install stopped");
    }
  }

  async function sha256(path: string): Promise<string> {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) {
      throwIfStopped();
      hash.update(chunk as Buffer);
    }
    return hash.digest("hex");
  }

  function sleep(ms: number): Promise<void> {
    throwIfStopped();
    return new Promise((done, fail) => {
      const onStop = () => {
        clearTimeout(timer);
        fail(new StoppedError("embedding model install stopped"));
      };
      const timer = setTimeout(() => {
        stopController.signal.removeEventListener("abort", onStop);
        done();
      }, ms);
      stopController.signal.addEventListener("abort", onStop, { once: true });
    });
  }

  async function isVerifiedInstall(): Promise<boolean> {
    if ((await readIfExists(markerPath)) !== markerBody) {
      return false;
    }
    for (const file of manifest.files) {
      if ((await fileSize(localPath(file))) !== file.size) {
        return false;
      }
    }
    return true;
  }

  /** One HTTP attempt; appends to `partPath` until `file.size` bytes. */
  async function fetchInto(file: EmbeddingModelFile, partPath: string) {
    let offset = (await fileSize(partPath)) ?? 0;
    if (offset > file.size) {
      console.error("[embeddings] oversized partial model file removed", {
        ...context(),
        offset,
      });
      await rm(partPath);
      offset = 0;
    }
    progress.offset = offset;
    if (offset === file.size) {
      return;
    }

    const url = `${baseUrl}/${manifest.modelId}/resolve/${manifest.revision}/${file.path}`;
    const request = new AbortController();
    const abort = () => request.abort();
    stopController.signal.addEventListener("abort", abort, { once: true });
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const armStall = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        request.abort();
      }, stallTimeoutMs);
    };
    const networkError = (error: unknown): Error => {
      if (stopController.signal.aborted) {
        return new StoppedError("embedding model install stopped");
      }
      if (stalled) {
        return new TransientDownloadError(
          `download stalled for ${stallTimeoutMs}ms: ${url}`,
        );
      }
      return new TransientDownloadError(
        `network error for ${url}: ${describeError(toError(error))}`,
      );
    };

    let handle: FileHandle | null = null;
    try {
      throwIfStopped();
      const headers: Record<string, string> = {
        "accept-encoding": "identity",
      };
      if (offset > 0) {
        headers.range = `bytes=${offset}-`;
      }
      armStall();
      let response: Response;
      try {
        response = await fetch(url, { headers, signal: request.signal });
      } catch (error) {
        throw networkError(error);
      }
      armStall();

      if (isTransientStatus(response.status)) {
        throw new TransientDownloadError(`HTTP ${response.status} for ${url}`);
      }
      if (response.status === 206 && offset > 0) {
        const expected = `bytes ${offset}-${file.size - 1}/${file.size}`;
        const actual = response.headers.get("content-range");
        if (actual !== expected) {
          await rm(partPath);
          throw new Error(
            `unexpected Content-Range for ${url}: ${String(actual)}, expected ${expected}`,
          );
        }
        console.info("[embeddings] resuming model download", context());
      } else if (response.status === 200) {
        if (offset > 0) {
          console.warn(
            "[embeddings] server ignored Range, restarting model file",
            context(),
          );
          offset = 0;
          progress.offset = 0;
        }
      } else {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      if (response.body === null) {
        throw new Error(`empty response body for ${url}`);
      }

      handle = await open(partPath, offset > 0 ? "a" : "w");
      const reader = response.body.getReader();
      for (;;) {
        let chunk: Awaited<ReturnType<typeof reader.read>>;
        try {
          chunk = await reader.read();
        } catch (error) {
          throw networkError(error);
        }
        if (chunk.done) {
          break;
        }
        armStall();
        if (offset + chunk.value.byteLength > file.size) {
          await handle.close();
          handle = null;
          await rm(partPath);
          throw new Error(`model file exceeds manifest size: ${file.path}`);
        }
        await handle.writeFile(chunk.value);
        offset += chunk.value.byteLength;
        progress.offset = offset;
      }
      if (offset < file.size) {
        throw new TransientDownloadError(
          `response ended at ${offset} of ${file.size} bytes: ${url}`,
        );
      }
    } finally {
      clearTimeout(timer);
      stopController.signal.removeEventListener("abort", abort);
      request.abort();
      await handle?.close();
    }
  }

  async function downloadFile(file: EmbeddingModelFile): Promise<void> {
    const target = localPath(file);
    const partPath = `${target}.part`;
    await mkdir(dirname(target), { recursive: true });
    for (let attempt = 1; ; attempt += 1) {
      progress.attempt = attempt;
      try {
        await fetchInto(file, partPath);
        break;
      } catch (error) {
        if (!(error instanceof TransientDownloadError)) {
          throw error;
        }
        if (attempt >= maxAttempts) {
          throw error;
        }
        const delayMs = retryDelaysMs[attempt - 1]!;
        console.warn("[embeddings] model download retry scheduled", {
          ...context(),
          maxAttempts,
          delayMs,
          error: error.message,
        });
        await sleep(delayMs);
      }
    }
    const actual = await sha256(partPath);
    if (actual !== file.sha256) {
      await rm(partPath);
      throw new Error(
        `SHA-256 mismatch for ${file.path}: ${actual}, expected ${file.sha256}`,
      );
    }
    await rename(partPath, target);
  }

  async function ensureFile(file: EmbeddingModelFile): Promise<void> {
    throwIfStopped();
    progress.file = file.path;
    progress.offset = 0;
    progress.attempt = 0;
    const target = localPath(file);
    const size = await fileSize(target);
    if (size !== null) {
      if (size === file.size && (await sha256(target)) === file.sha256) {
        return;
      }
      console.error("[embeddings] invalid cached model file removed", {
        ...context(),
        size,
      });
      await rm(target);
    }
    await downloadFile(file);
  }

  function fail(error: unknown): void {
    const failure = toError(error);
    console.error("[embeddings] model install failed", {
      ...context(),
      error: describeError(failure),
    });
    transition({ status: "failed", error: failure });
  }

  async function runInstall(): Promise<void> {
    try {
      await rm(markerPath, { force: true });
      for (const file of manifest.files) {
        await ensureFile(file);
      }
      throwIfStopped();
      await writeFile(`${markerPath}.tmp`, markerBody);
      await rename(`${markerPath}.tmp`, markerPath);
    } catch (error) {
      if (error instanceof StoppedError) {
        console.info("[embeddings] model install stopped", context());
        return;
      }
      fail(error);
      return;
    }
    transition({ status: "ready" });
    console.info("[embeddings] model ready", {
      modelId: manifest.modelId,
      revision: manifest.revision,
    });
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    getState: () => state,
    isReady: () => state.status === "ready",
    requireModelDir() {
      if (state.status !== "ready") {
        throw new Error(`embedding model is not ready (${state.status})`);
      }
      return modelDir;
    },
    async start() {
      if (started) {
        throw new Error("embedding model manager already started");
      }
      started = true;
      let verified: boolean;
      try {
        verified = await isVerifiedInstall();
      } catch (error) {
        fail(error);
        return;
      }
      if (verified) {
        transition({ status: "ready" });
        return;
      }
      transition({ status: "downloading" });
      install = runInstall();
    },
    onReady(listener) {
      listeners.push(listener);
    },
    async stop() {
      stopController.abort();
      await install;
    },
  };
}

/** Manager for engines that need no model files (fake / injected engines). */
export function createInstalledEmbeddingModelManager(): EmbeddingModelManager {
  return {
    getState: () => ({ status: "ready" }),
    isReady: () => true,
    requireModelDir() {
      throw new Error("this embedding engine has no model directory");
    },
    async start() {},
    onReady() {},
    async stop() {},
  };
}
