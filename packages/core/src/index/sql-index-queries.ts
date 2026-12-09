import type { ItemFile, Tag } from "@collector/shared";
import type {
  AdjacentItemAnchor,
  AdjacentItemsResult,
  ItemIdListOptions,
  ItemIdPageOptions,
  ReconcileFingerprint,
} from "../adapters/types.js";
import type { NavSearchFilter } from "../search/nav-filter.js";
import { isFolderFilter, isTagFilter } from "../search/nav-filter.js";
import { resolveItemIdOrderByClause } from "./item-id-sort.js";
import {
  assertSqlInListSize,
  chunkSqlInList,
  itemRowToFile,
  sqlInPlaceholders,
  sqlPageClause,
  type ItemRow,
  type SqlIndexSelector,
} from "./sql-index-helpers.js";
import { parseStoredReconcileFingerprint } from "../vault/reconcile-fingerprint.js";

export interface SqlSelectRow {
  id: string;
}

type TagWithCount = Tag & { item_count: number };

function ftsFilterParts(filter: NavSearchFilter): {
  extraJoin: string;
  joinBinds: unknown[];
  folderClause: string;
  folderBinds: unknown[];
} {
  let extraJoin = "";
  const joinBinds: unknown[] = [];

  if (isTagFilter(filter)) {
    extraJoin =
      "INNER JOIN item_tags it ON it.item_id = i.id AND it.tag_id = ?";
    joinBinds.push(filter.tagId);
  }

  let folderClause = "";
  const folderBinds: unknown[] = [];
  if (isFolderFilter(filter)) {
    folderClause = "AND i.folder_path = ?";
    folderBinds.push(filter.folderPath);
  }

  return { extraJoin, joinBinds, folderClause, folderBinds };
}

export async function listVaultItemIds(
  selector: SqlIndexSelector,
  vaultId: string,
): Promise<string[]> {
  const rows = await selector.select<SqlSelectRow>(
    "SELECT id FROM items WHERE vault_id = ?",
    [vaultId],
  );
  return rows.map((row) => row.id);
}

/** First item id with exact canonical url in the vault (#747). */
export async function findItemIdByUrl(
  selector: SqlIndexSelector,
  vaultId: string,
  url: string,
): Promise<string | null> {
  const rows = await selector.select<SqlSelectRow>(
    "SELECT id FROM items WHERE vault_id = ? AND url = ? LIMIT 1",
    [vaultId, url],
  );
  return rows[0]?.id ?? null;
}

export async function listItemFilesByIds(
  selector: SqlIndexSelector,
  vaultId: string,
  itemIds: string[],
): Promise<ItemFile[]> {
  if (itemIds.length === 0) {
    return [];
  }
  assertSqlInListSize(itemIds.length, "listItemFilesByIds");

  const byId = new Map<string, ItemRow>();
  const tagsByItem = new Map<string, string[]>();
  const collectionsByItem = new Map<string, string[]>();
  const sideDataLoaded = new Set<string>();

  for (const chunk of chunkSqlInList(itemIds)) {
    const placeholders = sqlInPlaceholders(chunk.length);
    const rows = await selector.select<ItemRow>(
      `SELECT
         id, vault_id, title, description, url, content_type, source_type,
         source_id, metadata_json, properties_json, thumbnail_path,
         folder_path, content_revision, word_count, character_count,
         created_at, updated_at
       FROM items
       WHERE vault_id = ? AND id IN (${placeholders})`,
      [vaultId, ...chunk],
    );
    for (const row of rows) {
      byId.set(row.id, row);
    }

    const foundIds: string[] = [];
    for (const id of chunk) {
      if (!byId.has(id) || sideDataLoaded.has(id)) {
        continue;
      }
      sideDataLoaded.add(id);
      foundIds.push(id);
    }
    if (foundIds.length === 0) {
      continue;
    }

    const foundPlaceholders = sqlInPlaceholders(foundIds.length);
    const tagRows = await selector.select<{
      item_id: string;
      tag_id: string;
    }>(
      `SELECT item_id, tag_id FROM item_tags WHERE item_id IN (${foundPlaceholders})`,
      foundIds,
    );
    const collectionRows = await selector.select<{
      item_id: string;
      collection_id: string;
    }>(
      `SELECT item_id, collection_id
       FROM item_collections
       WHERE item_id IN (${foundPlaceholders})`,
      foundIds,
    );

    for (const row of tagRows) {
      const list = tagsByItem.get(row.item_id) ?? [];
      list.push(row.tag_id);
      tagsByItem.set(row.item_id, list);
    }
    for (const row of collectionRows) {
      const list = collectionsByItem.get(row.item_id) ?? [];
      list.push(row.collection_id);
      collectionsByItem.set(row.item_id, list);
    }
  }

  const result: ItemFile[] = [];
  for (const id of itemIds) {
    const row = byId.get(id);
    if (!row) {
      continue;
    }
    try {
      result.push(
        itemRowToFile(
          row,
          tagsByItem.get(id) ?? [],
          collectionsByItem.get(id) ?? [],
        ),
      );
    } catch {
      // Corrupt metadata_json (or other row shape): skip this id for this
      // response; row stays in DB until filesystem sync re-upserts it.
    }
  }
  return result;
}

export async function listVaultItemSyncMeta(
  selector: SqlIndexSelector,
  vaultId: string,
): Promise<
  Array<{
    id: string;
    file_mtime_ms: number | null;
    updated_at: string;
    content_revision: number;
    created_at: string;
  }>
> {
  const rows = await selector.select<{
    id: string;
    file_mtime_ms: number | null;
    updated_at: string;
    content_revision: number;
    created_at: string;
  }>(
    `SELECT id, file_mtime_ms, updated_at, content_revision, created_at
     FROM items WHERE vault_id = ?`,
    [vaultId],
  );
  return rows;
}

/**
 * Presentation stamps (file_mtime_ms) in the same order as `itemIds` (#623).
 * Fail-fast when an indexed id lacks mtime — do not invent defaults.
 */
export async function listItemPresentationStampsByIds(
  selector: SqlIndexSelector,
  vaultId: string,
  itemIds: string[],
): Promise<string[]> {
  if (itemIds.length === 0) {
    return [];
  }
  const placeholders = sqlInPlaceholders(itemIds.length);
  const rows = await selector.select<{
    id: string;
    file_mtime_ms: number | null;
  }>(
    `SELECT id, file_mtime_ms
     FROM items
     WHERE vault_id = ? AND id IN (${placeholders})`,
    [vaultId, ...itemIds],
  );
  const byId = new Map(rows.map((row) => [row.id, row.file_mtime_ms]));
  return itemIds.map((id) => {
    if (!byId.has(id)) {
      throw new Error(`Missing index row for item ${id}`);
    }
    const mtime = byId.get(id);
    if (mtime === null || mtime === undefined) {
      throw new Error(`Missing file_mtime_ms for indexed item ${id}`);
    }
    return String(mtime);
  });
}

export async function listItemSyncMetaByIds(
  selector: SqlIndexSelector,
  vaultId: string,
  itemIds: string[],
): Promise<
  Array<{
    id: string;
    file_mtime_ms: number | null;
    updated_at: string;
    content_revision: number;
    created_at: string;
  }>
> {
  if (itemIds.length === 0) {
    return [];
  }
  const placeholders = sqlInPlaceholders(itemIds.length);
  return selector.select(
    `SELECT id, file_mtime_ms, updated_at, content_revision, created_at
     FROM items WHERE vault_id = ? AND id IN (${placeholders})`,
    [vaultId, ...itemIds],
  );
}

export async function getReconcileFingerprint(
  selector: SqlIndexSelector,
  vaultId: string,
): Promise<ReconcileFingerprint | null> {
  const rows = await selector.select<{
    reconcile_fingerprint_json: string | null;
  }>(
    `SELECT reconcile_fingerprint_json FROM vaults WHERE id = ?`,
    [vaultId],
  );
  if (rows.length === 0) {
    return null;
  }
  return parseStoredReconcileFingerprint(rows[0]!.reconcile_fingerprint_json);
}

export async function searchItemIds(
  selector: SqlIndexSelector,
  vaultId: string,
  ftsQuery: string,
  filter: NavSearchFilter,
  options?: ItemIdPageOptions,
): Promise<string[]> {
  const { extraJoin, joinBinds, folderClause, folderBinds } =
    ftsFilterParts(filter);
  const page = sqlPageClause(options);

  const rows = await selector.select<SqlSelectRow>(
    `SELECT i.id
     FROM items_fts
     INNER JOIN items i ON i.id = items_fts.item_id
     ${extraJoin}
     WHERE items_fts MATCH ?
       AND i.vault_id = ?
       ${folderClause}
     ORDER BY rank
     ${page.sql}`,
    [...joinBinds, ftsQuery, vaultId, ...folderBinds, ...page.binds],
  );
  return rows.map((row) => row.id);
}

export async function countSearchItemIds(
  selector: SqlIndexSelector,
  vaultId: string,
  ftsQuery: string,
  filter: NavSearchFilter,
): Promise<number> {
  const { extraJoin, joinBinds, folderClause, folderBinds } =
    ftsFilterParts(filter);

  const rows = await selector.select<{ count: number }>(
    `SELECT COUNT(*) AS count
     FROM items_fts
     INNER JOIN items i ON i.id = items_fts.item_id
     ${extraJoin}
     WHERE items_fts MATCH ?
       AND i.vault_id = ?
       ${folderClause}`,
    [...joinBinds, ftsQuery, vaultId, ...folderBinds],
  );
  return rows[0]?.count ?? 0;
}

/**
 * Aggregate from item_tags→items first, then join tags.
 * Avoids the planner Cartesian (tags × vault items) that appears when
 * idx_items_vault_id exists but stats favor scanning items before tag_id.
 * Exported for EXPLAIN QUERY PLAN tests.
 */
export const LIST_TAGS_WITH_COUNTS_SQL = `SELECT t.id, t.name, t.color, t.created_at, c.item_count
     FROM tags t
     INNER JOIN (
       SELECT it.tag_id AS tag_id, COUNT(*) AS item_count
       FROM item_tags it
       INNER JOIN items i ON i.id = it.item_id AND i.vault_id = ?
       GROUP BY it.tag_id
     ) c ON c.tag_id = t.id
     WHERE t.vault_id = ?
     ORDER BY t.name COLLATE NOCASE`;

export async function listTagsWithCounts(
  selector: SqlIndexSelector,
  vaultId: string,
): Promise<TagWithCount[]> {
  // Aggregated lists are document-derived (#842): only tags currently linked
  // to indexed items. Orphan tags.json / index rows stay out of listTags.
  const rows = await selector.select<{
    id: string;
    name: string;
    color: string | null;
    created_at: string;
    item_count: number;
  }>(LIST_TAGS_WITH_COUNTS_SQL, [vaultId, vaultId]);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    color: row.color,
    created_at: row.created_at,
    item_count: row.item_count,
  }));
}

/** Tag ids currently linked to at least one indexed item in the vault (#935). */
export async function listReferencedTagIds(
  selector: SqlIndexSelector,
  vaultId: string,
): Promise<string[]> {
  const rows = await selector.select<{ tag_id: string }>(
    `SELECT DISTINCT it.tag_id AS tag_id
     FROM item_tags it
     INNER JOIN items i ON i.id = it.item_id AND i.vault_id = ?`,
    [vaultId],
  );
  return rows.map((row) => row.tag_id);
}

/** Index tag rows with zero item_tags references (#935). */
export async function listOrphanTagIds(
  selector: SqlIndexSelector,
  vaultId: string,
): Promise<string[]> {
  const rows = await selector.select<{ id: string }>(
    `SELECT t.id
     FROM tags t
     WHERE t.vault_id = ?
       AND NOT EXISTS (
         SELECT 1 FROM item_tags it WHERE it.tag_id = t.id
       )`,
    [vaultId],
  );
  return rows.map((row) => row.id);
}

export async function listItemIdsByTag(
  selector: SqlIndexSelector,
  vaultId: string,
  tagId: string,
  options?: ItemIdListOptions,
): Promise<string[]> {
  const page = sqlPageClause(options);
  const orderBy = resolveItemIdOrderByClause(options?.sort);
  const rows = await selector.select<SqlSelectRow>(
    `SELECT i.id
     FROM items i
     INNER JOIN item_tags it ON it.item_id = i.id
     WHERE i.vault_id = ?
       AND it.tag_id = ?
     ${orderBy}
     ${page.sql}`,
    [vaultId, tagId, ...page.binds],
  );
  return rows.map((row) => row.id);
}

export async function listItemIdsByFolder(
  selector: SqlIndexSelector,
  vaultId: string,
  folderPath: string,
  options?: ItemIdListOptions,
): Promise<string[]> {
  const page = sqlPageClause(options);
  const orderBy = resolveItemIdOrderByClause(options?.sort);
  const rows = await selector.select<SqlSelectRow>(
    `SELECT i.id
     FROM items i
     WHERE i.vault_id = ?
       AND i.folder_path = ?
     ${orderBy}
     ${page.sql}`,
    [vaultId, folderPath, ...page.binds],
  );
  return rows.map((row) => row.id);
}

export async function listItemIdsByFolderPrefix(
  selector: SqlIndexSelector,
  vaultId: string,
  folderPath: string,
  options?: ItemIdListOptions,
): Promise<string[]> {
  const page = sqlPageClause(options);
  const orderBy = resolveItemIdOrderByClause(options?.sort);
  const rows = await selector.select<SqlSelectRow>(
    `SELECT i.id
     FROM items i
     WHERE i.vault_id = ?
       AND (i.folder_path = ? OR i.folder_path LIKE ?)
     ${orderBy}
     ${page.sql}`,
    [vaultId, folderPath, `${folderPath}/%`, ...page.binds],
  );
  return rows.map((row) => row.id);
}

export async function getAdjacentItems(
  selector: SqlIndexSelector,
  vaultId: string,
  anchor: AdjacentItemAnchor,
): Promise<AdjacentItemsResult> {
  const prevRows = await selector.select<{ id: string; title: string }>(
    `SELECT id, title
     FROM items
     WHERE vault_id = ?
       AND folder_path = ?
       AND (
         created_at < ?
         OR (created_at = ? AND id < ?)
       )
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [
      vaultId,
      anchor.folder_path,
      anchor.created_at,
      anchor.created_at,
      anchor.id,
    ],
  );
  const nextRows = await selector.select<{ id: string; title: string }>(
    `SELECT id, title
     FROM items
     WHERE vault_id = ?
       AND folder_path = ?
       AND (
         created_at > ?
         OR (created_at = ? AND id > ?)
       )
     ORDER BY created_at ASC, id ASC
     LIMIT 1`,
    [
      vaultId,
      anchor.folder_path,
      anchor.created_at,
      anchor.created_at,
      anchor.id,
    ],
  );
  const prev = prevRows[0];
  const next = nextRows[0];
  return {
    prev: prev ? { id: prev.id, title: prev.title } : null,
    next: next ? { id: next.id, title: next.title } : null,
  };
}

export async function listItemIdsByNavFilter(
  selector: SqlIndexSelector,
  vaultId: string,
  filter: NavSearchFilter,
  options?: ItemIdPageOptions,
): Promise<string[]> {
  if (isTagFilter(filter)) {
    return listItemIdsByTag(selector, vaultId, filter.tagId, options);
  }
  if (isFolderFilter(filter)) {
    return listItemIdsByFolder(
      selector,
      vaultId,
      filter.folderPath,
      options,
    );
  }

  const page = sqlPageClause(options);
  const orderBy = resolveItemIdOrderByClause(options?.sort);
  const rows = await selector.select<SqlSelectRow>(
    `SELECT i.id
     FROM items i
     WHERE i.vault_id = ?
     ${orderBy}
     ${page.sql}`,
    [vaultId, ...page.binds],
  );
  return rows.map((row) => row.id);
}

export async function countItemIdsByNavFilter(
  selector: SqlIndexSelector,
  vaultId: string,
  filter: NavSearchFilter,
): Promise<number> {
  if (isTagFilter(filter)) {
    const rows = await selector.select<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM items i
       INNER JOIN item_tags it ON it.item_id = i.id
       WHERE i.vault_id = ?
         AND it.tag_id = ?`,
      [vaultId, filter.tagId],
    );
    return rows[0]?.count ?? 0;
  }
  if (isFolderFilter(filter)) {
    const rows = await selector.select<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM items i
       WHERE i.vault_id = ?
         AND i.folder_path = ?`,
      [vaultId, filter.folderPath],
    );
    return rows[0]?.count ?? 0;
  }

  const rows = await selector.select<{ count: number }>(
    `SELECT COUNT(*) AS count
     FROM items i
     WHERE i.vault_id = ?`,
    [vaultId],
  );
  return rows[0]?.count ?? 0;
}

export async function listFolderItemCounts(
  selector: SqlIndexSelector,
  vaultId: string,
): Promise<Array<{ folder_path: string; item_count: number }>> {
  const rows = await selector.select<{
    folder_path: string;
    item_count: number;
  }>(
    `SELECT folder_path, COUNT(*) AS item_count
     FROM items
     WHERE vault_id = ?
     GROUP BY folder_path`,
    [vaultId],
  );
  return rows;
}
