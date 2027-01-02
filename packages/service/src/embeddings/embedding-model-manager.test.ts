import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_MODEL_REVISION } from "@collector/core";
import {
  createEmbeddingModelManager,
  EMBEDDING_MODEL_RETRY_DELAYS_MS,
  EMBEDDING_MODEL_STALL_TIMEOUT_MS,
  type EmbeddingModelManager,
  type EmbeddingModelManagerOptions,
} from "./embedding-model-manager.js";
import { EMBEDDING_MODEL_MANIFEST } from "./embedding-model-manifest.js";

const BODY = Buffer.from("0123456789".repeat(100));
const FILE = "onnx/model.onnx";
const manifest = {
  modelId: "org/model",
  revision: "rev1",
  files: [
    {
      path: FILE,
      size: BODY.length,
      sha256: createHash("sha256").update(BODY).digest("hex"),
    },
  ],
};

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const serveFull: Handler = (_req, res) => {
  res.writeHead(200).end(BODY);
};

const serveRange: Handler = (req, res) => {
  const range = req.headers.range;
  if (range === undefined) {
    serveFull(req, res);
    return;
  }
  const from = Number(/bytes=(\d+)-/.exec(range)![1]);
  res
    .writeHead(206, {
      "content-range": `bytes ${from}-${BODY.length - 1}/${BODY.length}`,
    })
    .end(BODY.subarray(from));
};

const stallMidBody: Handler = (_req, res) => {
  res.writeHead(200);
  res.write(BODY.subarray(0, 100));
};

describe("createEmbeddingModelManager", () => {
  let cacheDir: string;
  let server: Server;
  let baseUrl: string;
  let handler: Handler;
  let requests: Array<{ url: string; range: string | undefined }>;
  let managers: EmbeddingModelManager[];
  let target: string;

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-model-"));
    target = join(cacheDir, "org", "model", "rev1", "onnx", "model.onnx");
    requests = [];
    managers = [];
    handler = serveRange;
    server = createServer((req, res) => {
      requests.push({ url: req.url!, range: req.headers.range });
      handler(req, res);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    await Promise.all(managers.map((m) => m.stop()));
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(cacheDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function create(extra: Partial<EmbeddingModelManagerOptions> = {}) {
    const manager = createEmbeddingModelManager({
      cacheDir,
      manifest,
      baseUrl,
      stallTimeoutMs: 5_000,
      retryDelaysMs: [1, 1, 1, 1],
      ...extra,
    });
    managers.push(manager);
    return manager;
  }

  async function settle(manager: EmbeddingModelManager) {
    await manager.start();
    await vi.waitFor(
      () => expect(["ready", "failed"]).toContain(manager.getState().status),
      { timeout: 10_000, interval: 10 },
    );
    return manager.getState();
  }

  async function seed(path: string, data: Buffer) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  }

  it("pins defaults and the shipped manifest", () => {
    expect(EMBEDDING_MODEL_STALL_TIMEOUT_MS).toBe(60_000);
    expect(EMBEDDING_MODEL_RETRY_DELAYS_MS).toEqual([
      10_000, 30_000, 120_000, 300_000,
    ]);
    expect(EMBEDDING_MODEL_MANIFEST.revision).toBe(EMBEDDING_MODEL_REVISION);
    expect(EMBEDDING_MODEL_MANIFEST.files.map((f) => f.path).sort()).toEqual([
      "config.json",
      "onnx/model.onnx",
      "tokenizer.json",
      "tokenizer_config.json",
    ]);
  });

  it("downloads in the background and notifies readiness once", async () => {
    const manager = create();
    const onReady = vi.fn();
    manager.onReady(onReady);
    expect(manager.getState()).toEqual({ status: "absent" });
    expect(() => manager.requireModelDir()).toThrow(/not ready/);
    await manager.start();
    expect(manager.getState()).toEqual({ status: "downloading" });
    await expect(manager.start()).rejects.toThrow(/already started/);
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
    expect(manager.isReady()).toBe(true);
    expect(await readFile(target)).toEqual(BODY);
    expect(requests).toEqual([
      { url: `/org/model/resolve/rev1/${FILE}`, range: undefined },
    ]);

    const next = create();
    await next.start();
    expect(next.isReady()).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it("keeps a slow download alive while data keeps arriving", async () => {
    handler = (_req, res) => {
      res.writeHead(200);
      let sent = 0;
      const tick = setInterval(() => {
        res.write(BODY.subarray(sent, sent + 100));
        sent += 100;
        if (sent === BODY.length) {
          clearInterval(tick);
          res.end();
        }
      }, 80);
    };
    const state = await settle(
      create({ stallTimeoutMs: 500, retryDelaysMs: [] }),
    );
    expect(state).toEqual({ status: "ready" });
  });

  it("aborts a stalled body and resumes with Range", async () => {
    handler = (req, res) =>
      (requests.length === 1 ? stallMidBody : serveRange)(req, res);
    expect(await settle(create({ stallTimeoutMs: 300 }))).toEqual({
      status: "ready",
    });
    expect(requests[1]?.range).toBe("bytes=100-");
    expect(console.warn).toHaveBeenCalledWith(
      "[embeddings] model download retry scheduled",
      expect.objectContaining({ file: FILE, offset: 100, attempt: 1 }),
    );
  });

  it("treats missing response headers as a stall", async () => {
    handler = () => {};
    const state = await settle(
      create({ stallTimeoutMs: 100, retryDelaysMs: [] }),
    );
    expect(state).toMatchObject({ status: "failed" });
    expect(String((state as { error: Error }).error)).toMatch(/stalled/);
  });

  it("restarts the file when the server ignores Range", async () => {
    await seed(`${target}.part`, BODY.subarray(0, 50));
    handler = serveFull;
    expect(await settle(create())).toEqual({ status: "ready" });
    expect(await readFile(target)).toEqual(BODY);
  });

  it("fails on an unexpected Content-Range", async () => {
    await seed(`${target}.part`, BODY.subarray(0, 50));
    handler = (_req, res) => {
      res.writeHead(206, { "content-range": "bytes 0-999/1000" }).end(BODY);
    };
    expect(await settle(create())).toMatchObject({ status: "failed" });
    expect(requests).toHaveLength(1);
  });

  it("gives up after five transient attempts and logs context", async () => {
    handler = (_req, res) => {
      res.writeHead(503).end();
    };
    expect(await settle(create())).toMatchObject({ status: "failed" });
    expect(requests).toHaveLength(5);
    expect(console.error).toHaveBeenCalledWith(
      "[embeddings] model install failed",
      expect.objectContaining({
        modelId: "org/model",
        revision: "rev1",
        file: FILE,
        offset: 0,
        attempt: 5,
        error: expect.stringContaining("503"),
      }),
    );
  });

  it("does not retry 404", async () => {
    handler = (_req, res) => {
      res.writeHead(404).end();
    };
    expect(await settle(create())).toMatchObject({ status: "failed" });
    expect(requests).toHaveLength(1);
  });

  it("does not retry a hash mismatch and drops the file", async () => {
    handler = (_req, res) => {
      res.writeHead(200).end(Buffer.alloc(BODY.length, 1));
    };
    expect(await settle(create())).toMatchObject({ status: "failed" });
    expect(requests).toHaveLength(1);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}.part`)).toBe(false);
  });

  it("stop closes the partial file and a later start resumes it", async () => {
    handler = stallMidBody;
    const first = create();
    await first.start();
    await vi.waitFor(async () => {
      expect((await stat(`${target}.part`)).size).toBe(100);
    });
    await first.stop();
    expect(console.error).not.toHaveBeenCalled();

    handler = serveRange;
    expect(await settle(create())).toEqual({ status: "ready" });
    expect(requests[1]?.range).toBe("bytes=100-");
  });

  it("stop interrupts a retry pause", async () => {
    handler = (_req, res) => {
      res.writeHead(500).end();
    };
    const manager = create({ retryDelaysMs: [60_000] });
    await manager.start();
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    await manager.stop();
    expect(requests).toHaveLength(1);
  });

  it("adopts an existing unmarked cache without downloading", async () => {
    await seed(target, BODY);
    expect(await settle(create())).toEqual({ status: "ready" });
    expect(requests).toHaveLength(0);
  });

  it("replaces a corrupt cached file", async () => {
    await seed(target, Buffer.alloc(BODY.length, 1));
    expect(await settle(create())).toEqual({ status: "ready" });
    expect(await readFile(target)).toEqual(BODY);
  });
});
