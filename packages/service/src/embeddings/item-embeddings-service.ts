import type { SqlExecutor, SqlReader } from "@collector/db";
import type {
  EmbeddingEngine,
  FolderMoveSuggestion,
  ItemEmbeddingRefreshInput,
  ItemEmbeddingsPort,
  SimilarItemHit,
} from "@collector/core";
import {
  DEFAULT_ON_DEMAND_FOLDER_NEIGHBOR_LIMIT,
  FakeEmbeddingEngine,
  findSimilarItemIds,
  getItemEmbedding,
  planOnDemandFolderEmbeddingInputs,
  recomputeItemEmbeddingsBatch,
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
  resolveActiveVaultId?: () => string | null;
}): ItemEmbeddingsService {
  const engine = resolveEmbeddingEngine({
    cacheDir: deps.cacheDir,
    override: deps.engine,
  });

  /** Serialize on-demand encodes per vault (open item before neighbors). */
  const onDemandByVault = new Map<string, Promise<void>>();

  function resolveVaultId(): string | null {
    const vaultId = deps.resolveActiveVaultId?.() ?? null;
    if (vaultId === null || !vaultId.trim()) {
      return null;
    }
    return vaultId;
  }

  function enqueueOnDemand(
    vaultId: string,
    itemId: string,
    neighborLimit: number,
  ): Promise<void> {
    const previous = onDemandByVault.get(vaultId) ?? Promise.resolve();
    const chained = previous
      .catch((error: unknown) => {
        console.error("[collector] prior on-demand embedding encode failed", {
          vaultId,
          itemId,
          neighborLimit,
          error,
        });
      })
      .then(async () => {
        const inputs = await planOnDemandFolderEmbeddingInputs(deps.getDb(), {
          vaultId,
          modelId: engine.modelId,
          itemId,
          neighborLimit,
        });
        if (inputs.length === 0) {
          return;
        }
        await recomputeItemEmbeddingsBatch(deps.getDb(), engine, inputs);
      })
      .finally(() => {
        if (onDemandByVault.get(vaultId) === chained) {
          onDemandByVault.delete(vaultId);
        }
      });
    onDemandByVault.set(vaultId, chained);
    return chained;
  }

  return {
    engine,
    async refresh(inputs: ItemEmbeddingRefreshInput[]): Promise<void> {
      if (inputs.length === 0) {
        return;
      }
      await recomputeItemEmbeddingsBatch(deps.getDb(), engine, inputs);
    },
    async findSimilarItems(
      itemId: string,
      limit: number,
    ): Promise<SimilarItemHit[]> {
      const db = deps.getDb();
      const vaultId = resolveVaultId();
      const stored = await getItemEmbedding(db, itemId);
      const queryReady =
        stored !== null && stored.modelId === engine.modelId;

      if (vaultId !== null) {
        if (!queryReady) {
          // Sync: only the open card so related can return among ready neighbors.
          await enqueueOnDemand(vaultId, itemId, 0);
        }
        // Neighbors warm in the background (catch-up / next open also fills).
        void enqueueOnDemand(
          vaultId,
          itemId,
          DEFAULT_ON_DEMAND_FOLDER_NEIGHBOR_LIMIT,
        );
      }

      return findSimilarItemIds(db, engine, itemId, limit);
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
