import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMBEDDING_DIMS, EMBEDDING_MODEL_REVISION } from "@collector/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TRANSFORMERS_ENCODE_BATCH_SIZE,
} from "./transformers-engine.js";

describe("TransformersEmbeddingEngine", () => {
  let cacheDir = "";

  afterEach(async () => {
    vi.doUnmock("@huggingface/transformers");
    vi.resetModules();
    if (cacheDir) {
      await rm(cacheDir, { recursive: true, force: true });
      cacheDir = "";
    }
  });

  it("throws before the model is ready without loading a pipeline", async () => {
    const pipeline = vi.fn();
    vi.doMock("@huggingface/transformers", () => ({ env: {}, pipeline }));
    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({
      requireModelDir: () => {
        throw new Error("embedding model is not ready");
      },
    });
    await expect(engine.encode(["Garden roses"])).rejects.toThrow(/not ready/);
    expect(pipeline).not.toHaveBeenCalled();
  });

  it("loads the pipeline from the local model directory only", async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-transformers-cache-"));
    const env = {
      allowLocalModels: false,
      allowRemoteModels: true,
      useFSCache: true,
      localModelPath: "",
    };
    const extractor = vi.fn(async (texts: string | string[]) => {
      const batch = Array.isArray(texts) ? texts : [texts];
      return new Float32Array(batch.length * EMBEDDING_DIMS);
    });
    const pipeline = vi.fn(async () => extractor);

    vi.doMock("@huggingface/transformers", () => ({
      env,
      pipeline,
    }));

    // Fresh import so the mock is visible to getPipeline's dynamic import.
    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({
      requireModelDir: () => join(cacheDir, EMBEDDING_MODEL_REVISION),
    });
    await engine.encode(["Garden roses"]);

    expect(env).toEqual({
      allowLocalModels: true,
      allowRemoteModels: false,
      useFSCache: false,
      localModelPath: cacheDir,
    });
    expect(pipeline).toHaveBeenCalledWith(
      "feature-extraction",
      EMBEDDING_MODEL_REVISION,
      { dtype: "fp32", local_files_only: true },
    );
    expect(extractor).toHaveBeenCalledWith(["Garden roses"], {
      pooling: "mean",
      normalize: true,
    });
  });

  it("clears pipelinePromise after load failure so a later encode can retry", async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-transformers-cache-"));
    const env = {
      cacheDir: null as string | null,
      allowLocalModels: true,
    };
    const pipeline = vi
      .fn()
      .mockRejectedValueOnce(new Error("download failed"))
      .mockResolvedValueOnce(async (texts: string | string[]) => {
        const batch = Array.isArray(texts) ? texts : [texts];
        return new Float32Array(batch.length * EMBEDDING_DIMS);
      });

    vi.doMock("@huggingface/transformers", () => ({
      env,
      pipeline,
    }));

    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({ requireModelDir: () => cacheDir });

    await expect(engine.encode(["first"])).rejects.toThrow(/download failed/);
    await expect(engine.encode(["retry"])).resolves.toHaveLength(1);
    expect(pipeline).toHaveBeenCalledTimes(2);
  });

  it("rejects empty text before calling the model", async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-transformers-cache-"));
    const extractor = vi.fn();
    const pipeline = vi.fn(async () => extractor);
    vi.doMock("@huggingface/transformers", () => ({
      env: { cacheDir: null, allowLocalModels: true },
      pipeline,
    }));

    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({ requireModelDir: () => cacheDir });
    await expect(engine.encode(["ok", "  "])).rejects.toThrow(/empty text/);
    expect(pipeline).not.toHaveBeenCalled();
  });

  it("encodes a small batch in one pipeline call and slices vectors", async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-transformers-cache-"));
    const extractor = vi.fn(async (texts: string | string[]) => {
      const batch = Array.isArray(texts) ? texts : [texts];
      const data = new Float32Array(batch.length * EMBEDDING_DIMS);
      for (let i = 0; i < batch.length; i += 1) {
        data[i * EMBEDDING_DIMS] = i + 1;
      }
      return data;
    });
    const pipeline = vi.fn(async () => extractor);
    vi.doMock("@huggingface/transformers", () => ({
      env: { cacheDir: null, allowLocalModels: true },
      pipeline,
    }));

    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({ requireModelDir: () => cacheDir });
    const vectors = await engine.encode(["a", "b", "c"]);

    expect(extractor).toHaveBeenCalledTimes(1);
    expect(extractor).toHaveBeenCalledWith(["a", "b", "c"], {
      pooling: "mean",
      normalize: true,
    });
    expect(vectors).toHaveLength(3);
    expect(vectors[0]![0]).toBe(1);
    expect(vectors[1]![0]).toBe(2);
    expect(vectors[2]![0]).toBe(3);
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMS);
  });

  it("splits large inputs into encode sub-batches", async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-transformers-cache-"));
    const extractor = vi.fn(async (texts: string | string[]) => {
      const batch = Array.isArray(texts) ? texts : [texts];
      return new Float32Array(batch.length * EMBEDDING_DIMS);
    });
    const pipeline = vi.fn(async () => extractor);
    vi.doMock("@huggingface/transformers", () => ({
      env: { cacheDir: null, allowLocalModels: true },
      pipeline,
    }));

    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({ requireModelDir: () => cacheDir });
    const texts = Array.from(
      { length: TRANSFORMERS_ENCODE_BATCH_SIZE + 3 },
      (_, i) => `note ${i}`,
    );
    const vectors = await engine.encode(texts);

    expect(extractor).toHaveBeenCalledTimes(2);
    expect(extractor.mock.calls[0]![0]).toHaveLength(
      TRANSFORMERS_ENCODE_BATCH_SIZE,
    );
    expect(extractor.mock.calls[1]![0]).toHaveLength(3);
    expect(vectors).toHaveLength(texts.length);
  });

  it("rejects tensor length that does not match batch * dims", async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-transformers-cache-"));
    const extractor = vi.fn(async () => new Float32Array(10));
    const pipeline = vi.fn(async () => extractor);
    vi.doMock("@huggingface/transformers", () => ({
      env: { cacheDir: null, allowLocalModels: true },
      pipeline,
    }));

    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({ requireModelDir: () => cacheDir });
    await expect(engine.encode(["a", "b"])).rejects.toThrow(/dims mismatch/);
  });
});
