import type { IndexedItemMetadata } from "../../adapters/types.js";
import {
  serializeMetadata,
  serializeProperties,
  sqlRowPlaceholders,
} from "../sql-index-helpers.js";

/** Shared INSERT … ON CONFLICT body for single and batch metadata upserts. */
export const ITEMS_METADATA_UPSERT_COLUMNS = `id, vault_id, title, description, url, content_type, source_type, source_id,
          metadata_json, properties_json, thumbnail_path, has_content_file,
          folder_path, created_at, updated_at, file_mtime_ms, content_revision,
          word_count, character_count`;

export const ITEMS_METADATA_UPSERT_SET = `vault_id = excluded.vault_id,
          title = excluded.title,
          description = excluded.description,
          url = excluded.url,
          content_type = excluded.content_type,
          source_type = excluded.source_type,
          source_id = excluded.source_id,
          metadata_json = excluded.metadata_json,
          properties_json = excluded.properties_json,
          thumbnail_path = excluded.thumbnail_path,
          folder_path = excluded.folder_path,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          file_mtime_ms = excluded.file_mtime_ms,
          content_revision = excluded.content_revision,
          word_count = excluded.word_count,
          character_count = excluded.character_count`;

export const ITEMS_METADATA_COLUMN_COUNT = 19;

export function itemsMetadataUpsertSql(rowCount: number): string {
  const values =
    rowCount === 1
      ? "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      : sqlRowPlaceholders(rowCount, ITEMS_METADATA_COLUMN_COUNT);
  return `INSERT INTO items (
          ${ITEMS_METADATA_UPSERT_COLUMNS}
        ) VALUES ${values}
        ON CONFLICT(id) DO UPDATE SET
          ${ITEMS_METADATA_UPSERT_SET}`;
}

/** Append one metadata row's binds (always has_content_file = 0). */
export function appendMetadataRowBinds(
  target: unknown[],
  record: IndexedItemMetadata,
  vaultId: string,
): void {
  const { item } = record;
  target.push(
    item.id,
    vaultId,
    item.title,
    item.description,
    item.url ?? null,
    item.content_type,
    item.source_type,
    item.source_id ?? null,
    serializeMetadata(item.metadata),
    serializeProperties(item.properties),
    item.thumbnail ?? null,
    0,
    item.folder_path ?? "",
    item.created_at,
    item.updated_at,
    record.fileMtimeMs ?? null,
    item.content_revision,
    item.word_count,
    item.character_count,
  );
}
