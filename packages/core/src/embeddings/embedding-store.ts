import type { SqlExecutor, SqlReader } from "@collector/db";
import {
  sqlInPlaceholders,
  sqlRowPlaceholders,
} from "../index/sql-index-helpers.js";
import { mappingsHaveOverlappingIds } from "../util/id-rewrite-mappings.js";
import { rebuildAllFolderCentroids } from "./folder-centroid-store.js";
import type { ItemEmbeddingPut, ItemEmbeddingRow } from "./types.js";
import { blobToVector, vectorToBlob } from "./vector-blob.js";

type SqlEmbeddingDb = SqlExecutor & SqlReader;

type EmbeddingSqlRow = {
  item_id: string;
  model_id: string;
  content_revision: number;
  input_fingerprint: string;
  dims: number;
  vector: Uint8Array;
  updated_at: string;
};

const EMBEDDING_INSERT_COLUMNS = 7;
/** SQLite bind limit is 999; keep multi-row inserts well under that. */
export const EMBEDDING_INSERT_CHUNK = Math.min(
  100,
  Math.floor(999 / EMBEDDING_INSERT_COLUMNS),
);
/** Chunk size for IN (...) selects/deletes by item id. */
export const EMBEDDING_ID_CHUNK = 500;

const UPSERT_EMBEDDING_SQL = `INSERT INTO item_embeddings (
  item_id, model_id, content_revision, input_fingerprint, dims, vector, updated_at
) VALUES ${"{VALUES}"}
ON CONFLICT(item_id) DO UPDATE SET
  model_id = excluded.model_id,
  content_revision = excluded.content_revision,
  input_fingerprint = excluded.input_fingerprint,
  dims = excluded.dims,
  vector = excluded.vector,
  updated_at = excluded.updated_at`;

function rowToEmbedding(row: EmbeddingSqlRow): ItemEmbeddingRow {
  const vector = blobToVector(row.vector);
  if (vector.length !== row.dims) {
    throw new Error(
      `item embedding dims mismatch for ${row.item_id}: row=${row.dims} blob=${vector.length}`,
    );
  }
  return {
    itemId: row.item_id,
    modelId: row.model_id,
    contentRevision: row.content_revision,
    inputFingerprint: row.input_fingerprint,
    dims: row.dims,
    vector,
    updatedAt: row.updated_at,
  };
}

function pushEmbeddingBinds(binds: unknown[], row: ItemEmbeddingPut): void {
  if (row.vector.length === 0) {
    throw new Error(`empty embedding vector for ${row.itemId}`);
  }
  binds.push(
    row.itemId,
    row.modelId,
    row.contentRevision,
    row.inputFingerprint,
    row.vector.length,
    vectorToBlob(row.vector),
    row.updatedAt,
  );
}

export async function putItemEmbeddingsBatch(
  db: SqlExecutor,
  rows: readonly ItemEmbeddingPut[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  for (let offset = 0; offset < rows.length; offset += EMBEDDING_INSERT_CHUNK) {
    const chunk = rows.slice(offset, offset + EMBEDDING_INSERT_CHUNK);
    const binds: unknown[] = [];
    for (const row of chunk) {
      pushEmbeddingBinds(binds, row);
    }
    await db.execute(
      UPSERT_EMBEDDING_SQL.replace(
        "{VALUES}",
        sqlRowPlaceholders(chunk.length, EMBEDDING_INSERT_COLUMNS),
      ),
      binds,
    );
  }
}

export async function putItemEmbedding(
  db: SqlExecutor,
  row: ItemEmbeddingPut,
): Promise<void> {
  await putItemEmbeddingsBatch(db, [row]);
}

export async function getItemEmbedding(
  db: SqlReader,
  itemId: string,
): Promise<ItemEmbeddingRow | null> {
  const rows = await db.select<EmbeddingSqlRow>(
    `SELECT item_id, model_id, content_revision, input_fingerprint, dims, vector, updated_at
     FROM item_embeddings WHERE item_id = ?`,
    [itemId],
  );
  const row = rows[0];
  return row ? rowToEmbedding(row) : null;
}

export async function getItemEmbeddingsByIds(
  db: SqlReader,
  itemIds: readonly string[],
): Promise<Map<string, ItemEmbeddingRow>> {
  const out = new Map<string, ItemEmbeddingRow>();
  if (itemIds.length === 0) {
    return out;
  }
  for (let offset = 0; offset < itemIds.length; offset += EMBEDDING_ID_CHUNK) {
    const chunk = itemIds.slice(offset, offset + EMBEDDING_ID_CHUNK);
    const rows = await db.select<EmbeddingSqlRow>(
      `SELECT item_id, model_id, content_revision, input_fingerprint, dims, vector, updated_at
       FROM item_embeddings WHERE item_id IN (${sqlInPlaceholders(chunk.length)})`,
      [...chunk],
    );
    for (const row of rows) {
      out.set(row.item_id, rowToEmbedding(row));
    }
  }
  return out;
}

export async function deleteItemEmbeddingsBatch(
  db: SqlExecutor,
  itemIds: readonly string[],
): Promise<void> {
  if (itemIds.length === 0) {
    return;
  }
  for (let offset = 0; offset < itemIds.length; offset += EMBEDDING_ID_CHUNK) {
    const chunk = itemIds.slice(offset, offset + EMBEDDING_ID_CHUNK);
    await db.execute(
      `DELETE FROM item_embeddings WHERE item_id IN (${sqlInPlaceholders(chunk.length)})`,
      [...chunk],
    );
  }
}

export async function deleteItemEmbedding(
  db: SqlExecutor,
  itemId: string,
): Promise<void> {
  await deleteItemEmbeddingsBatch(db, [itemId]);
}

export async function listItemEmbeddingsForModel(
  db: SqlReader,
  modelId: string,
): Promise<ItemEmbeddingRow[]> {
  const rows = await db.select<EmbeddingSqlRow>(
    `SELECT item_id, model_id, content_revision, input_fingerprint, dims, vector, updated_at
     FROM item_embeddings WHERE model_id = ?`,
    [modelId],
  );
  return rows.map(rowToEmbedding);
}

/**
 * Load embeddings for a model whose items sit in one of `folderPaths`
 * (typically a folder ancestor chain). Excludes `excludeItemId`.
 */
export async function listItemEmbeddingsForModelInFolders(
  db: SqlReader,
  modelId: string,
  folderPaths: readonly string[],
  excludeItemId: string,
): Promise<ItemEmbeddingRow[]> {
  if (folderPaths.length === 0) {
    throw new Error(
      "listItemEmbeddingsForModelInFolders folderPaths must be non-empty",
    );
  }
  const folderPlaceholders = folderPaths.map(() => "?").join(", ");
  const rows = await db.select<EmbeddingSqlRow>(
    `SELECT e.item_id, e.model_id, e.content_revision, e.input_fingerprint,
            e.dims, e.vector, e.updated_at
     FROM item_embeddings e
     INNER JOIN items i ON i.id = e.item_id
     WHERE e.model_id = ?
       AND e.item_id != ?
       AND i.folder_path IN (${folderPlaceholders})`,
    [modelId, excludeItemId, ...folderPaths],
  );
  return rows.map(rowToEmbedding);
}

export async function rewriteItemEmbeddingId(
  db: SqlEmbeddingDb,
  oldId: string,
  newId: string,
): Promise<void> {
  if (oldId === newId) {
    return;
  }
  const modelIds = await rewriteItemEmbeddingIds(db, [{ oldId, newId }]);
  for (const modelId of modelIds) {
    await rebuildAllFolderCentroids(db, modelId);
  }
}

/**
 * Rebind embedding PKs for many items in shared SELECT/DELETE/INSERT round-trips.
 * Does not rebuild folder centroids — callers rebuild after related item rows settle.
 * Requires disjoint old/new id sets (no swap/chain/duplicate targets). Callers with
 * overlapping mappings must rewrite one item at a time via rewriteItemEmbeddingId.
 * Returns the model ids touched by remapped rows (empty when nothing moved).
 */
export async function rewriteItemEmbeddingIds(
  db: SqlEmbeddingDb,
  mappings: Array<{ oldId: string; newId: string }>,
): Promise<string[]> {
  const active = mappings.filter((mapping) => mapping.oldId !== mapping.newId);
  if (active.length === 0) {
    return [];
  }
  if (mappingsHaveOverlappingIds(active)) {
    throw new Error(
      "rewriteItemEmbeddingIds: overlapping old/new ids; use rewriteItemEmbeddingId per item",
    );
  }

  const oldIds = active.map((mapping) => mapping.oldId);
  const oldToNew = new Map(
    active.map((mapping) => [mapping.oldId, mapping.newId] as const),
  );

  const rows: EmbeddingSqlRow[] = [];
  for (let offset = 0; offset < oldIds.length; offset += EMBEDDING_ID_CHUNK) {
    const chunk = oldIds.slice(offset, offset + EMBEDDING_ID_CHUNK);
    const selected = await db.select<EmbeddingSqlRow>(
      `SELECT item_id, model_id, content_revision, input_fingerprint, dims, vector, updated_at
       FROM item_embeddings WHERE item_id IN (${sqlInPlaceholders(chunk.length)})`,
      chunk,
    );
    rows.push(...selected);
  }
  if (rows.length === 0) {
    return [];
  }

  await deleteItemEmbeddingsBatch(db, oldIds);

  const remapped: ItemEmbeddingPut[] = rows.map((row) => {
    const newId = oldToNew.get(row.item_id);
    if (!newId) {
      throw new Error(
        `rewriteItemEmbeddingIds: missing mapping for ${row.item_id}`,
      );
    }
    const embedding = rowToEmbedding(row);
    if (embedding.vector.length === 0) {
      throw new Error(`empty embedding vector for ${newId}`);
    }
    return {
      itemId: newId,
      modelId: embedding.modelId,
      contentRevision: embedding.contentRevision,
      inputFingerprint: embedding.inputFingerprint,
      vector: embedding.vector,
      updatedAt: embedding.updatedAt,
    };
  });

  // Plain INSERT (ids were deleted above); reuse upsert helper for chunking.
  await putItemEmbeddingsBatch(db, remapped);

  return [...new Set(remapped.map((row) => row.modelId))];
}
