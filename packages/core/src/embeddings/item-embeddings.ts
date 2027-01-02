import type { SqlExecutor, SqlReader } from "@collector/db";
import {
  folderPathAncestorChain,
  isInboxFolderName,
} from "@collector/shared";
import type { ItemEmbeddingRefreshInput } from "../adapters/types.js";
import { sqlInPlaceholders } from "../index/sql-index-helpers.js";
import { nowIso } from "../util/ids.js";
import { buildEmbedText } from "./build-embed-text.js";
import { cosineSimilarity, rankByCosine } from "./cosine.js";
import {
  deleteItemEmbeddingsBatch,
  EMBEDDING_ID_CHUNK,
  getItemEmbedding,
  getItemEmbeddingsByIds,
  listItemEmbeddingsForModelInFolders,
  putItemEmbeddingsBatch,
} from "./embedding-store.js";
import {
  listFolderCentroidsForModel,
  rebuildFolderCentroid,
} from "./folder-centroid-store.js";
import {
  cosineToUnitInterval,
  folderPathNameTokens,
  hybridFolderMoveScore,
  itemSignalNameTokens,
  tokenSetOverlap,
} from "./folder-move-score.js";
import {
  STALE_EMBEDDING_REVISION,
  fingerprintEmbedText,
  needsRecompute,
} from "./invalidation.js";
import type {
  EmbeddingEngine,
  FolderMoveSuggestion,
  ItemEmbeddingPut,
  SimilarItemHit,
} from "./types.js";

type SqlEmbeddingDb = SqlExecutor & SqlReader;

export type ItemEmbeddingSource = ItemEmbeddingRefreshInput;

async function itemFolderPathsById(
  db: SqlReader,
  itemIds: readonly string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (const itemId of itemIds) {
    out.set(itemId, null);
  }
  if (itemIds.length === 0) {
    return out;
  }
  for (let offset = 0; offset < itemIds.length; offset += EMBEDDING_ID_CHUNK) {
    const chunk = itemIds.slice(offset, offset + EMBEDDING_ID_CHUNK);
    const rows = await db.select<{ id: string; folder_path: string }>(
      `SELECT id, folder_path FROM items WHERE id IN (${sqlInPlaceholders(chunk.length)})`,
      [...chunk],
    );
    for (const row of rows) {
      out.set(row.id, row.folder_path);
    }
  }
  return out;
}

async function rebuildCentroidsForItemFolder(
  db: SqlEmbeddingDb,
  folderPath: string | null,
  modelIds: Iterable<string>,
): Promise<void> {
  if (folderPath === null) {
    return;
  }
  const seen = new Set<string>();
  for (const modelId of modelIds) {
    if (seen.has(modelId)) {
      continue;
    }
    seen.add(modelId);
    await rebuildFolderCentroid(db, folderPath, modelId);
  }
}

/**
 * Recompute or clear the embedding for one item.
 * Returns whether a vector row is present afterwards.
 * Rebuilds the item's folder centroid when the vector row changes.
 */
export async function recomputeItemEmbedding(
  db: SqlEmbeddingDb,
  engine: EmbeddingEngine,
  source: ItemEmbeddingSource,
): Promise<boolean> {
  const results = await recomputeItemEmbeddingsBatch(db, engine, [source]);
  return results.get(source.itemId) ?? false;
}

type PreparedEncode = {
  source: ItemEmbeddingSource;
  folderPath: string | null;
  inputFingerprint: string;
  text: string;
  previousModelId: string | null;
};

/**
 * Batch encode + write vectors; rebuild each touched folder centroid once.
 * Empty / no-signal sources clear their row the same way as single recompute.
 */
export async function recomputeItemEmbeddingsBatch(
  db: SqlEmbeddingDb,
  engine: EmbeddingEngine,
  sources: readonly ItemEmbeddingSource[],
): Promise<Map<string, boolean>> {
  const present = new Map<string, boolean>();
  if (sources.length === 0) {
    return present;
  }

  const toEncode: PreparedEncode[] = [];
  const centroidFolders = new Map<string, Set<string>>();
  const itemIds = sources.map((source) => source.itemId);
  const folderById = await itemFolderPathsById(db, itemIds);
  const storedById = await getItemEmbeddingsByIds(db, itemIds);

  const noteCentroid = (folderPath: string | null, modelIds: Iterable<string>) => {
    if (folderPath === null) {
      return;
    }
    let set = centroidFolders.get(folderPath);
    if (!set) {
      set = new Set();
      centroidFolders.set(folderPath, set);
    }
    for (const modelId of modelIds) {
      set.add(modelId);
    }
  };

  const idsToDelete: string[] = [];
  for (const source of sources) {
    const folderPath = folderById.get(source.itemId) ?? null;
    const built = buildEmbedText({
      title: source.title,
      description: source.description,
      tagNames: source.tagNames,
      body: source.body ?? undefined,
    });

    if (built === null) {
      const stored = storedById.get(source.itemId);
      idsToDelete.push(source.itemId);
      if (stored !== undefined) {
        noteCentroid(folderPath, [stored.modelId, engine.modelId]);
      }
      present.set(source.itemId, false);
      continue;
    }

    const inputFingerprint = fingerprintEmbedText(built.text);
    const stored = storedById.get(source.itemId) ?? null;
    if (
      !needsRecompute(stored, {
        modelId: engine.modelId,
        contentRevision: source.contentRevision,
        inputFingerprint,
      })
    ) {
      present.set(source.itemId, true);
      continue;
    }

    toEncode.push({
      source,
      folderPath,
      inputFingerprint,
      text: built.text,
      previousModelId: stored?.modelId ?? null,
    });
  }

  await deleteItemEmbeddingsBatch(db, idsToDelete);

  if (toEncode.length > 0) {
    const vectors = await engine.encode(toEncode.map((row) => row.text));
    if (vectors.length !== toEncode.length) {
      throw new Error(
        `embedding engine returned ${vectors.length} vectors for ${toEncode.length} texts`,
      );
    }
    const updatedAt = nowIso();
    const rowsToPut: ItemEmbeddingPut[] = [];
    for (let i = 0; i < toEncode.length; i += 1) {
      const row = toEncode[i]!;
      const vector = vectors[i];
      if (!vector) {
        throw new Error(
          `embedding engine returned no vector for ${row.source.itemId}`,
        );
      }
      if (vector.length !== engine.dims) {
        throw new Error(
          `embedding dims mismatch for ${row.source.itemId}: got ${vector.length}, expected ${engine.dims}`,
        );
      }
      rowsToPut.push({
        itemId: row.source.itemId,
        modelId: engine.modelId,
        contentRevision: row.source.contentRevision,
        inputFingerprint: row.inputFingerprint,
        vector,
        updatedAt,
      });
      const modelIds = [engine.modelId];
      if (row.previousModelId !== null) {
        modelIds.push(row.previousModelId);
      }
      noteCentroid(row.folderPath, modelIds);
      present.set(row.source.itemId, true);
    }
    await putItemEmbeddingsBatch(db, rowsToPut);
  }

  for (const [folderPath, modelIds] of centroidFolders) {
    await rebuildCentroidsForItemFolder(db, folderPath, modelIds);
  }
  return present;
}

/**
 * Durably flag stored vectors that a deferred refresh would have replaced.
 * Ordinary edits keep `content_revision`, so the fingerprint decides.
 * The old vector stays readable until reconcile recomputes it; vectors of
 * items that lost their signal are removed right away.
 */
export async function markDeferredItemEmbeddingsStale(
  db: SqlEmbeddingDb,
  engine: EmbeddingEngine,
  sources: readonly ItemEmbeddingSource[],
): Promise<void> {
  const storedById = await getItemEmbeddingsByIds(
    db,
    sources.map((source) => source.itemId),
  );
  const stale: string[] = [];
  const noSignal: ItemEmbeddingSource[] = [];
  for (const source of sources) {
    const stored = storedById.get(source.itemId);
    if (stored === undefined) {
      continue;
    }
    const built = buildEmbedText({
      title: source.title,
      description: source.description,
      tagNames: source.tagNames,
      body: source.body ?? undefined,
    });
    if (built === null) {
      noSignal.push(source);
    } else if (
      needsRecompute(stored, {
        modelId: engine.modelId,
        contentRevision: source.contentRevision,
        inputFingerprint: fingerprintEmbedText(built.text),
      })
    ) {
      stale.push(source.itemId);
    }
  }
  // Clearing needs no model, and reconcile never revisits no-signal items.
  await recomputeItemEmbeddingsBatch(db, engine, noSignal);
  for (let offset = 0; offset < stale.length; offset += EMBEDDING_ID_CHUNK) {
    const chunk = stale.slice(offset, offset + EMBEDDING_ID_CHUNK);
    await db.execute(
      `UPDATE item_embeddings SET content_revision = ?
       WHERE item_id IN (${sqlInPlaceholders(chunk.length)})`,
      [STALE_EMBEDDING_REVISION, ...chunk],
    );
  }
}

/**
 * Rank neighbors by cosine within the query item's folder ancestor chain
 * (same folder → parents → root), matching related fallback scope (#603/#414).
 *
 * Candidate embeddings are loaded already scoped in SQL (C ≪ E); ranking uses
 * bounded top-k rather than a full sort.
 */
export async function findSimilarItemIds(
  db: SqlEmbeddingDb,
  engine: EmbeddingEngine,
  itemId: string,
  limit: number,
): Promise<SimilarItemHit[]> {
  if (limit <= 0) {
    throw new Error("findSimilarItemIds limit must be positive");
  }

  const queryRow = await getItemEmbedding(db, itemId);
  if (queryRow === null || queryRow.modelId !== engine.modelId) {
    return [];
  }

  const queryFolderRows = await db.select<{ folder_path: string }>(
    `SELECT folder_path FROM items WHERE id = ?`,
    [itemId],
  );
  const queryFolder = queryFolderRows[0]?.folder_path;
  if (queryFolder === undefined) {
    return [];
  }
  const allowedFolders = folderPathAncestorChain(queryFolder);

  const candidates = await listItemEmbeddingsForModelInFolders(
    db,
    engine.modelId,
    allowedFolders,
    itemId,
  );

  return rankByCosine(
    queryRow.vector,
    candidates.map((row) => ({ id: row.itemId, vector: row.vector })),
    limit,
  );
}

export type SuggestItemFolderMovesOptions = {
  /** Vault-relative folder paths to consider (from folder tree). */
  candidateFolderPaths: readonly string[];
};

/**
 * Hybrid rank of destination folders for moving an item (centroid + name overlap).
 * Excludes the item's current folder and Inbox. Zero-score folders are dropped.
 */
export async function suggestItemFolderMoves(
  db: SqlEmbeddingDb,
  engine: EmbeddingEngine,
  itemId: string,
  limit: number,
  options: SuggestItemFolderMovesOptions,
): Promise<FolderMoveSuggestion[]> {
  if (limit <= 0) {
    throw new Error("suggestItemFolderMoves limit must be positive");
  }

  const metaRows = await db.select<{
    folder_path: string;
    title: string;
    description: string;
  }>(
    `SELECT folder_path, title, description FROM items WHERE id = ?`,
    [itemId],
  );
  const meta = metaRows[0];
  if (meta === undefined) {
    return [];
  }

  const tagRows = await db.select<{ name: string }>(
    `SELECT t.name AS name
     FROM item_tags it
     INNER JOIN tags t ON t.id = it.tag_id
     WHERE it.item_id = ?`,
    [itemId],
  );
  const tagNames = tagRows.map((row) => row.name);
  const itemTokens = itemSignalNameTokens({
    title: meta.title,
    description: meta.description,
    tagNames,
  });

  const queryRow = await getItemEmbedding(db, itemId);
  const queryVector =
    queryRow !== null && queryRow.modelId === engine.modelId
      ? queryRow.vector
      : null;

  const centroids =
    queryVector !== null
      ? await listFolderCentroidsForModel(db, engine.modelId)
      : [];
  const centroidByPath = new Map(
    centroids.map((row) => [row.folderPath, row] as const),
  );

  const currentFolder = meta.folder_path;
  const scored: FolderMoveSuggestion[] = [];

  for (const folderPath of options.candidateFolderPaths) {
    if (isInboxFolderName(folderPath)) {
      continue;
    }
    if (
      folderPath === currentFolder ||
      (isInboxFolderName(currentFolder) && isInboxFolderName(folderPath))
    ) {
      continue;
    }

    const nameOverlap = tokenSetOverlap(
      itemTokens,
      folderPathNameTokens(folderPath),
    );

    let centroidUnit: number | null = null;
    if (queryVector !== null) {
      const centroid = centroidByPath.get(folderPath);
      if (centroid !== undefined && centroid.itemCount > 0) {
        try {
          centroidUnit = cosineToUnitInterval(
            cosineSimilarity(queryVector, centroid.centroid),
          );
        } catch {
          centroidUnit = null;
        }
      }
    }

    const score = hybridFolderMoveScore({ centroidUnit, nameOverlap });
    if (score <= 0) {
      continue;
    }
    scored.push({ path: folderPath, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.path.localeCompare(b.path);
  });
  return scored.slice(0, limit);
}
