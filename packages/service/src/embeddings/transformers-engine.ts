import { mkdir } from "node:fs/promises";
import {
  EMBEDDING_DIMS,
  EMBEDDING_MODEL_ID,
  EMBEDDING_MODEL_REVISION,
  type EmbeddingEngine,
} from "@collector/core";

/** Cap batch size so one long note does not pad hundreds of short texts. */
export const TRANSFORMERS_ENCODE_BATCH_SIZE = 16;

type FeatureExtractionPipeline = (
  texts: string | string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ data: Float32Array | number[] } | Float32Array>;

export type TransformersEmbeddingEngineOptions = {
  /** Writable directory for Hugging Face model weights (must not be AppImage squashfs). */
  cacheDir: string;
};

function tensorData(
  result: { data: Float32Array | number[] } | Float32Array,
): Float32Array {
  if (result instanceof Float32Array) {
    return result;
  }
  if (result.data instanceof Float32Array) {
    return result.data;
  }
  return Float32Array.from(result.data);
}

/**
 * Local Transformers.js engine for paraphrase-multilingual-MiniLM-L12-v2 (#413).
 * Lazy-loads weights on first encode into a caller-provided writable cacheDir.
 */
export class TransformersEmbeddingEngine implements EmbeddingEngine {
  readonly modelId = EMBEDDING_MODEL_ID;
  readonly dims = EMBEDDING_DIMS;

  private readonly cacheDir: string;
  private pipelinePromise: Promise<FeatureExtractionPipeline> | null = null;

  constructor(options: TransformersEmbeddingEngineOptions) {
    const trimmed = options.cacheDir.trim();
    if (!trimmed) {
      throw new Error(
        "TransformersEmbeddingEngine requires a non-empty cacheDir",
      );
    }
    this.cacheDir = trimmed;
  }

  private async getPipeline(): Promise<FeatureExtractionPipeline> {
    if (!this.pipelinePromise) {
      this.pipelinePromise = (async () => {
        await mkdir(this.cacheDir, { recursive: true });
        const { env, pipeline } = await import("@huggingface/transformers");
        env.cacheDir = this.cacheDir;
        // Packaged AppImage resources are read-only; never probe /models next to the bundle.
        env.allowLocalModels = false;
        return (await pipeline("feature-extraction", this.modelId, {
          cache_dir: this.cacheDir,
          revision: EMBEDDING_MODEL_REVISION,
        })) as FeatureExtractionPipeline;
      })().catch((error: unknown) => {
        // Allow a later encode to retry after transient download/mkdir failure.
        this.pipelinePromise = null;
        throw error;
      });
    }
    return this.pipelinePromise;
  }

  async encode(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) {
      return [];
    }
    for (const text of texts) {
      if (text.trim().length === 0) {
        throw new Error("TransformersEmbeddingEngine.encode empty text");
      }
    }

    const extractor = await this.getPipeline();
    const out: Float32Array[] = [];

    for (
      let offset = 0;
      offset < texts.length;
      offset += TRANSFORMERS_ENCODE_BATCH_SIZE
    ) {
      const batch = texts.slice(offset, offset + TRANSFORMERS_ENCODE_BATCH_SIZE);
      const result = await extractor(batch, {
        pooling: "mean",
        normalize: true,
      });
      const data = tensorData(result);
      const expected = batch.length * this.dims;
      if (data.length !== expected) {
        throw new Error(
          `TransformersEmbeddingEngine dims mismatch: got ${data.length}, expected ${expected}`,
        );
      }
      for (let i = 0; i < batch.length; i += 1) {
        const start = i * this.dims;
        out.push(data.slice(start, start + this.dims));
      }
    }
    return out;
  }
}
