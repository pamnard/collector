import type { SqlReader } from "@collector/db";
import { folderPathAncestorChain } from "@collector/shared";
import type { ItemEmbeddingRefreshInput } from "../adapters/types.js";
import { sqlInPlaceholders } from "../index/sql-index-helpers.js";
import { buildEmbedText } from "./build-embed-text.js";
import { EMBED_MIN_TITLE_CHARS } from "./constants.js";

/** Max missing neighbors to encode with the open item for related teasers. */
export const DEFAULT_ON_DEMAND_FOLDER_NEIGHBOR_LIMIT = 24;

export type EmbeddingReconcileTickOptions = {
  vaultId: string;
  modelId: string;
  /** Max refresh inputs to return this tick. */
  batchSize: number;
  /** Max missing/stale candidates with enough signal to scan this tick. */
  scanLimit: number;
  /**
   * Keyset cursor: only consider item ids strictly greater than this.
   * Omit / undefined to scan from the start. Empty string is invalid.
   */
  afterItemId?: string;
};

export type EmbeddingReconcileTickStats = {
  scanned: number;
  skippedNoSignal: number;
  /** Signal candidates beyond batchSize (not returned this tick). */
  deferred: number;
  /** True when deferred > 0. */
  batchFull: boolean;
};

export type EmbeddingReconcileTickResult = {
  inputs: ItemEmbeddingRefreshInput[];
  stats: EmbeddingReconcileTickStats;
  /**
   * Keyset cursor for the next tick: last consumed item id (enqueued or
   * skipped-no-signal). Null when the scan window is empty (caller should
   * wrap to the start on the next attempt).
   */
  nextAfterItemId: string | null;
};

type CandidateRow = {
  item_id: string;
  title: string;
  description: string;
  content_revision: number;
};

/**
 * Candidate scan SQL without items_fts — FTS body is loaded only for the
 * enqueued batch. Exported for EXPLAIN QUERY PLAN tests.
 */
export function buildEmbeddingReconcileCandidateSql(
  afterClause: string,
): string {
  return `SELECT i.id AS item_id,
            i.title AS title,
            i.description AS description,
            i.content_revision AS content_revision
     FROM items i
     LEFT JOIN item_embeddings e ON e.item_id = i.id
     WHERE i.vault_id = ?
       AND (e.item_id IS NULL OR e.model_id != ?
            OR e.content_revision != i.content_revision)
       AND LENGTH(TRIM(i.title)) >= ?
       ${afterClause}
     ORDER BY i.id ASC
     LIMIT ?`;
}

/**
 * Select index items missing an embedding (or stale model_id / content_revision) that have enough
 * signal for buildEmbedText, for a bounded refreshEmbeddings enqueue (#742).
 *
 * Signal is filtered in SQL *before* LIMIT so empty-title rows cannot fill the
 * scan window and starve later items. Keyset `afterItemId` advances past
 * already-consumed ids across ticks (including permanent enqueue failures).
 *
 * Body text comes from items_fts only for the ≤ batchSize inputs that will be
 * enqueued — never for the full scan window — so the single-threaded SQLite
 * worker stays responsive for listFolderTree on startup.
 */
export async function planEmbeddingReconcileTick(
  db: SqlReader,
  options: EmbeddingReconcileTickOptions,
): Promise<EmbeddingReconcileTickResult> {
  if (options.batchSize <= 0) {
    throw new Error("embedding reconcile batchSize must be positive");
  }
  if (options.scanLimit <= 0) {
    throw new Error("embedding reconcile scanLimit must be positive");
  }
  if (!options.vaultId.trim()) {
    throw new Error("embedding reconcile vaultId is required");
  }
  if (!options.modelId.trim()) {
    throw new Error("embedding reconcile modelId is required");
  }
  if (options.afterItemId !== undefined && !options.afterItemId.trim()) {
    throw new Error("embedding reconcile afterItemId must be non-empty when set");
  }

  const afterItemId = options.afterItemId;
  const params: Array<string | number> = [
    options.vaultId,
    options.modelId,
    EMBED_MIN_TITLE_CHARS,
  ];
  let afterClause = "";
  if (afterItemId !== undefined) {
    afterClause = "AND i.id > ?";
    params.push(afterItemId);
  }
  params.push(options.scanLimit);

  const candidates = await db.select<CandidateRow>(
    buildEmbeddingReconcileCandidateSql(afterClause),
    params,
  );

  const tagsByItemId = await loadTagNamesByItemId(
    db,
    candidates.map((row) => row.item_id),
  );

  const provisional: ItemEmbeddingRefreshInput[] = [];
  let skippedNoSignal = 0;
  let deferred = 0;
  let lastConsumedId: string | null = null;

  for (const row of candidates) {
    const tagNames = tagsByItemId.get(row.item_id) ?? [];
    const input = provisionalEmbeddingInputFromRow(row, tagNames);
    if (input === null) {
      skippedNoSignal += 1;
      // Once the batch is full, do not advance past deferred signal rows
      // (SQL TRIM vs JS trim can leave whitespace-only titles in the window).
      if (deferred === 0) {
        lastConsumedId = row.item_id;
      }
      continue;
    }
    if (provisional.length >= options.batchSize) {
      deferred += 1;
      continue;
    }
    provisional.push(input);
    lastConsumedId = row.item_id;
  }

  const bodiesByItemId = await loadFtsBodiesByItemId(
    db,
    provisional.map((input) => input.itemId),
  );

  const inputs: ItemEmbeddingRefreshInput[] = provisional.map((input) => {
    const body = bodiesByItemId.get(input.itemId);
    if (body !== undefined && body.length > 0) {
      return { ...input, body };
    }
    return input;
  });

  return {
    inputs,
    stats: {
      scanned: candidates.length,
      skippedNoSignal,
      deferred,
      batchFull: deferred > 0,
    },
    nextAfterItemId: lastConsumedId,
  };
}

export type VaultEmbeddingCoverage = {
  ready: number;
  total: number;
};

/** Count vault items with enough title signal vs ready vectors for modelId. */
export async function countVaultEmbeddingCoverage(
  db: SqlReader,
  vaultId: string,
  modelId: string,
): Promise<VaultEmbeddingCoverage> {
  if (!vaultId.trim()) {
    throw new Error("embedding coverage vaultId is required");
  }
  if (!modelId.trim()) {
    throw new Error("embedding coverage modelId is required");
  }
  const rows = await db.select<{ total: number; ready: number }>(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN e.item_id IS NOT NULL AND e.model_id = ? THEN 1 ELSE 0 END) AS ready
     FROM items i
     LEFT JOIN item_embeddings e ON e.item_id = i.id
     WHERE i.vault_id = ?
       AND LENGTH(TRIM(i.title)) >= ?`,
    [modelId, vaultId, EMBED_MIN_TITLE_CHARS],
  );
  const row = rows[0];
  if (row === undefined) {
    throw new Error("embedding coverage query returned no row");
  }
  return {
    total: Number(row.total),
    ready: Number(row.ready ?? 0),
  };
}

export type OnDemandFolderEmbeddingOptions = {
  vaultId: string;
  modelId: string;
  itemId: string;
  /**
   * Missing neighbors in the folder ancestor chain to encode with the item.
   * `0` = open item only (no neighbor scan).
   */
  neighborLimit?: number;
};

/**
 * Build refresh inputs for the open item (if missing) plus up to neighborLimit
 * missing/stale neighbors in its folder ancestor chain (`0` = open item only).
 */
export async function planOnDemandFolderEmbeddingInputs(
  db: SqlReader,
  options: OnDemandFolderEmbeddingOptions,
): Promise<ItemEmbeddingRefreshInput[]> {
  if (!options.vaultId.trim()) {
    throw new Error("on-demand embeddings vaultId is required");
  }
  if (!options.modelId.trim()) {
    throw new Error("on-demand embeddings modelId is required");
  }
  if (!options.itemId.trim()) {
    throw new Error("on-demand embeddings itemId is required");
  }
  const neighborLimit =
    options.neighborLimit ?? DEFAULT_ON_DEMAND_FOLDER_NEIGHBOR_LIMIT;
  if (neighborLimit < 0) {
    throw new Error("on-demand embeddings neighborLimit must be >= 0");
  }

  const metaRows = await db.select<{
    vault_id: string;
    folder_path: string;
    title: string;
    description: string;
    content_revision: number;
    embedding_model_id: string | null;
  }>(
    `SELECT i.vault_id AS vault_id,
            i.folder_path AS folder_path,
            i.title AS title,
            i.description AS description,
            i.content_revision AS content_revision,
            e.model_id AS embedding_model_id
     FROM items i
     LEFT JOIN item_embeddings e ON e.item_id = i.id
     WHERE i.id = ?`,
    [options.itemId],
  );
  const meta = metaRows[0];
  if (meta === undefined || meta.vault_id !== options.vaultId) {
    return [];
  }

  const allowedFolders = folderPathAncestorChain(meta.folder_path);
  const metaById = new Map<string, CandidateRow>();
  const queryNeedsEncode =
    meta.embedding_model_id === null ||
    meta.embedding_model_id !== options.modelId;
  if (queryNeedsEncode) {
    metaById.set(options.itemId, {
      item_id: options.itemId,
      title: meta.title,
      description: meta.description,
      content_revision: meta.content_revision,
    });
  }

  if (neighborLimit > 0) {
    const neighborRows = await db.select<CandidateRow>(
      `SELECT i.id AS item_id,
              i.title AS title,
              i.description AS description,
              i.content_revision AS content_revision
       FROM items i
       LEFT JOIN item_embeddings e ON e.item_id = i.id
       WHERE i.vault_id = ?
         AND i.id != ?
         AND i.folder_path IN (${sqlInPlaceholders(allowedFolders.length)})
         AND (e.item_id IS NULL OR e.model_id != ?)
         AND LENGTH(TRIM(i.title)) >= ?
       ORDER BY i.id ASC
       LIMIT ?`,
      [
        options.vaultId,
        options.itemId,
        ...allowedFolders,
        options.modelId,
        EMBED_MIN_TITLE_CHARS,
        neighborLimit,
      ],
    );
    for (const row of neighborRows) {
      metaById.set(row.item_id, row);
    }
  }

  if (metaById.size === 0) {
    return [];
  }

  // On-demand related path: title/desc/tags are enough; skip FTS body load.
  return provisionalEmbeddingInputsFromRows(db, [...metaById.values()]);
}

function provisionalEmbeddingInputFromRow(
  row: CandidateRow,
  tagNames: string[],
): ItemEmbeddingRefreshInput | null {
  if (
    buildEmbedText({
      title: row.title,
      description: row.description,
      tagNames,
    }) === null
  ) {
    return null;
  }
  return {
    itemId: row.item_id,
    title: row.title,
    description: row.description,
    tagNames,
    contentRevision: row.content_revision,
  };
}

async function provisionalEmbeddingInputsFromRows(
  db: SqlReader,
  rows: CandidateRow[],
): Promise<ItemEmbeddingRefreshInput[]> {
  const tagsByItemId = await loadTagNamesByItemId(
    db,
    rows.map((row) => row.item_id),
  );
  const out: ItemEmbeddingRefreshInput[] = [];
  for (const row of rows) {
    const input = provisionalEmbeddingInputFromRow(
      row,
      tagsByItemId.get(row.item_id) ?? [],
    );
    if (input !== null) {
      out.push(input);
    }
  }
  return out;
}

async function loadTagNamesByItemId(
  db: SqlReader,
  itemIds: string[],
): Promise<Map<string, string[]>> {
  const tagsByItemId = new Map<string, string[]>();
  if (itemIds.length === 0) {
    return tagsByItemId;
  }

  const rows = await db.select<{ item_id: string; name: string }>(
    `SELECT it.item_id AS item_id, t.name AS name
     FROM item_tags it
     INNER JOIN tags t ON t.id = it.tag_id
     WHERE it.item_id IN (${sqlInPlaceholders(itemIds.length)})`,
    itemIds,
  );

  for (const row of rows) {
    const list = tagsByItemId.get(row.item_id);
    if (list) {
      list.push(row.name);
    } else {
      tagsByItemId.set(row.item_id, [row.name]);
    }
  }
  return tagsByItemId;
}

async function loadFtsBodiesByItemId(
  db: SqlReader,
  itemIds: string[],
): Promise<Map<string, string>> {
  const bodies = new Map<string, string>();
  if (itemIds.length === 0) {
    return bodies;
  }

  const rows = await db.select<{ item_id: string; content: string }>(
    `SELECT item_id AS item_id, content AS content
     FROM items_fts
     WHERE item_id IN (${sqlInPlaceholders(itemIds.length)})`,
    itemIds,
  );

  for (const row of rows) {
    bodies.set(row.item_id, row.content);
  }
  return bodies;
}
