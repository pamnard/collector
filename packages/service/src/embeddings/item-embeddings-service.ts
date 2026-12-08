import type { SqlExecutor, SqlReader } from "@collector/db";
import type {
  EmbeddingEngine,
  FolderMoveSuggestion,
  ItemEmbeddingRefreshInput,
  ItemEmbeddingsPort,
  SimilarItemHit,
} from "@collector/core";
import {
  FakeEmbeddingEngine,
  findSimilarItemIds,
  recomputeItemEmbedding,
  suggestItemFolderMoves,
} from "@collector/core/node";
import { TransformersEmbeddingEngine } from "./transformers-engine.js";

type SqlDb = SqlExecutor & SqlReader;

export type ItemEmbeddingsService = ItemEmbeddingsPort & {
  findSimilarItems(itemId: string, limit: number): Promise<SimilarItemHit[]>;
  suggestItemFolderMoves(
    itemId: string,
    limit: number,
    candidateFolderPaths: readonly string[],
  ): Promise<FolderMoveSuggestion[]>;
  readonly engine: EmbeddingEngine;
};

export function resolveEmbeddingEngine(input: {
  cacheDir: string;
  override?: EmbeddingEngine;
}): EmbeddingEngine {
  if (input.override) {
    return input.override;
  }
  const mode = process.env.COLLECTOR_EMBEDDINGS_ENGINE?.trim();
  if (mode === "fake") {
    return new FakeEmbeddingEngine();
  }
  if (mode === "transformers") {
    return new TransformersEmbeddingEngine({ cacheDir: input.cacheDir });
  }
  return new TransformersEmbeddingEngine({ cacheDir: input.cacheDir });
}

export function createItemEmbeddingsService(deps: {
  getDb: () => SqlDb;
  /** Writable cache for Transformers.js weights (ignored when `engine` is injected). */
  cacheDir: string;
  engine?: EmbeddingEngine;
}): ItemEmbeddingsService {
  const engine = resolveEmbeddingEngine({
    cacheDir: deps.cacheDir,
    override: deps.engine,
  });

  return {
    engine,
    async refresh(inputs: ItemEmbeddingRefreshInput[]): Promise<void> {
      if (inputs.length === 0) {
        return;
      }
      const db = deps.getDb();
      for (const input of inputs) {
        await recomputeItemEmbedding(db, engine, input);
      }
    },
    async findSimilarItems(
      itemId: string,
      limit: number,
    ): Promise<SimilarItemHit[]> {
      return findSimilarItemIds(deps.getDb(), engine, itemId, limit);
    },
    async suggestItemFolderMoves(
      itemId: string,
      limit: number,
      candidateFolderPaths: readonly string[],
    ): Promise<FolderMoveSuggestion[]> {
      return suggestItemFolderMoves(deps.getDb(), engine, itemId, limit, {
        candidateFolderPaths,
      });
    },
  };
}
