import type { FindSimilarItemsResult } from "@collector/api";
import type { SqlExecutor, SqlReader } from "@collector/db";
import type {
  EmbeddingEngine,
  FolderMoveSuggestion,
  ItemEmbeddingRefreshInput,
  ItemEmbeddingsPort,
} from "@collector/core";
import {
  DEFAULT_ON_DEMAND_FOLDER_NEIGHBOR_LIMIT,
  FakeEmbeddingEngine,
  findSimilarItemIds,
  getItemEmbedding,
  markDeferredItemEmbeddingsStale,
  planOnDemandFolderEmbeddingInputs,
  recomputeItemEmbeddingsBatch,
  suggestItemFolderMoves,
} from "@collector/core/node";
import {
  createEmbeddingModelManager,
  createInstalledEmbeddingModelManager,
  type EmbeddingModelManager,
} from "./embedding-model-manager.js";
import { TransformersEmbeddingEngine } from "./transformers-engine.js";

type SqlDb = SqlExecutor & SqlReader;

export type ItemEmbeddingsService = ItemEmbeddingsPort & {
  findSimilarItems(
    itemId: string,
    limit: number,
  ): Promise<FindSimilarItemsResult>;
  suggestItemFolderMoves(
    itemId: string,
    limit: number,
    candidateFolderPaths: readonly string[],
  ): Promise<FolderMoveSuggestion[]>;
  readonly engine: EmbeddingEngine;
  readonly model: EmbeddingModelManager;
  /** Remember refreshes skipped while the model is not ready. */
  deferRefresh(inputs: ItemEmbeddingRefreshInput[]): Promise<void>;
};

function resolveEmbeddingRuntime(input: {
  cacheDir: string;
  engine?: EmbeddingEngine;
  model?: EmbeddingModelManager;
}): { engine: EmbeddingEngine; model: EmbeddingModelManager } {
  if (input.engine) {
    return {
      engine: input.engine,
      model: input.model ?? createInstalledEmbeddingModelManager(),
    };
  }
  const mode = process.env.COLLECTOR_EMBEDDINGS_ENGINE?.trim();
  if (mode === "fake") {
    return {
      engine: new FakeEmbeddingEngine(),
      model: input.model ?? createInstalledEmbeddingModelManager(),
    };
  }
  if (mode !== undefined && mode !== "" && mode !== "transformers") {
    throw new Error(`unknown COLLECTOR_EMBEDDINGS_ENGINE: ${mode}`);
  }
  const model =
    input.model ?? createEmbeddingModelManager({ cacheDir: input.cacheDir });
  return {
    engine: new TransformersEmbeddingEngine({
      requireModelDir: () => model.requireModelDir(),
    }),
    model,
  };
}

export function createItemEmbeddingsService(deps: {
  getDb: () => SqlDb;
  /** Writable cache for model weights (ignored when `engine` is injected). */
  cacheDir: string;
  engine?: EmbeddingEngine;
  model?: EmbeddingModelManager;
  resolveActiveVaultId?: () => string | null;
}): ItemEmbeddingsService {
  const { engine, model } = resolveEmbeddingRuntime(deps);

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
    model,
    async deferRefresh(inputs) {
      await markDeferredItemEmbeddingsStale(deps.getDb(), engine.modelId, inputs);
    },
    async refresh(inputs: ItemEmbeddingRefreshInput[]): Promise<void> {
      if (inputs.length === 0) {
        return;
      }
      if (!model.isReady()) {
        throw new Error("embedding refresh requested before the model is ready");
      }
      await recomputeItemEmbeddingsBatch(deps.getDb(), engine, inputs);
    },
    async findSimilarItems(
      itemId: string,
      limit: number,
    ): Promise<FindSimilarItemsResult> {
      if (!Number.isFinite(limit) || limit <= 0) {
        throw new Error("findSimilarItems limit must be positive");
      }
      const db = deps.getDb();
      const stored = await getItemEmbedding(db, itemId);
      const queryReady =
        stored !== null && stored.modelId === engine.modelId;

      if (!model.isReady()) {
        // Reads never wait for or start the model download.
        if (!queryReady) {
          return { status: "unavailable", reason: "model-not-ready" };
        }
      } else {
        const vaultId = resolveVaultId();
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
      }

      return {
        status: "ready",
        hits: await findSimilarItemIds(db, engine, itemId, limit),
      };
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
