import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMBEDDING_MODEL_REVISION } from "@collector/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TransformersEmbeddingEngine } from "./transformers-engine.js";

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

  it("rejects empty cacheDir", () => {
    expect(() => new TransformersEmbeddingEngine({ cacheDir: "  " })).toThrow(
      /non-empty cacheDir/,
    );
  });

  it("creates cacheDir and passes it to transformers env + pipeline", async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "collector-transformers-cache-"));
    const env = {
      cacheDir: null as string | null,
      allowLocalModels: true,
    };
    const pipeline = vi.fn(async () => {
      return async () => new Float32Array(384);
    });

    vi.doMock("@huggingface/transformers", () => ({
      env,
      pipeline,
    }));

    // Fresh import so the mock is visible to getPipeline's dynamic import.
    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({ cacheDir });
    await engine.encode(["Garden roses"]);

    expect(env.cacheDir).toBe(cacheDir);
    expect(env.allowLocalModels).toBe(false);
    expect(pipeline).toHaveBeenCalledWith(
      "feature-extraction",
      engine.modelId,
      { cache_dir: cacheDir, revision: EMBEDDING_MODEL_REVISION },
    );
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
      .mockResolvedValueOnce(async () => new Float32Array(384));

    vi.doMock("@huggingface/transformers", () => ({
      env,
      pipeline,
    }));

    const { TransformersEmbeddingEngine: Engine } = await import(
      "./transformers-engine.js"
    );
    const engine = new Engine({ cacheDir });

    await expect(engine.encode(["first"])).rejects.toThrow(/download failed/);
    await expect(engine.encode(["retry"])).resolves.toHaveLength(1);
    expect(pipeline).toHaveBeenCalledTimes(2);
  });
});
