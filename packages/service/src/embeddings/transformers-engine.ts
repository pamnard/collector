import { basename, dirname } from "node:path";
import {
  EMBEDDING_DIMS,
  EMBEDDING_MODEL_ID,
  type EmbeddingEngine,
} from "@collector/core";

/** Cap batch size so one long note does not pad hundreds of short texts. */
export const TRANSFORMERS_ENCODE_BATCH_SIZE = 16;

type FeatureExtractionPipeline = (
  texts: string | string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ data: Float32Array | number[] } | Float32Array>;

export type TransformersEmbeddingEngineOptions = {
  /** Verified local model directory; must throw while the model is not ready. */
  requireModelDir: () => string;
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
 * Reads only files installed by the embedding model manager; never downloads.
 */
export class TransformersEmbeddingEngine implements EmbeddingEngine {
  readonly modelId = EMBEDDING_MODEL_ID;
  readonly dims = EMBEDDING_DIMS;

  private readonly requireModelDir: () => string;
  private pipelinePromise: Promise<FeatureExtractionPipeline> | null = null;

  constructor(options: TransformersEmbeddingEngineOptions) {
    this.requireModelDir = options.requireModelDir;
  }

  private async getPipeline(
    modelDir: string,
  ): Promise<FeatureExtractionPipeline> {
    if (!this.pipelinePromise) {
      this.pipelinePromise = (async () => {
        const { env, pipeline } = await import("@huggingface/transformers");
        env.allowRemoteModels = false;
        env.allowLocalModels = true;
        env.useFSCache = false;
        env.localModelPath = dirname(modelDir);
        return (await pipeline("feature-extraction", basename(modelDir), {
          dtype: "fp32",
          local_files_only: true,
        })) as FeatureExtractionPipeline;
      })().catch((error: unknown) => {
        console.error("[embeddings] local model load failed", {
          modelDir,
          error,
        });
        // Allow a later encode to retry after a load failure.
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

    const extractor = await this.getPipeline(this.requireModelDir());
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
