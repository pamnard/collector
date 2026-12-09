import type { IndexedItemMetadata } from "../../adapters/types.js";
import { INDEX_SYNC_WRITE_BATCH } from "../../util/concurrency.js";
import { invalidateVaultIdTitleCatalog } from "../../links/vault-id-title-catalog.js";
import {
  sqlInPlaceholders,
  SQL_INSERT_CHUNK,
} from "../sql-index-helpers.js";
import {
  replaceItemCollectionsForItemsBatch,
  replaceItemTagsForItemsBatch,
  type MetadataCollectionLink,
  type MetadataTagLink,
} from "./items-upsert-metadata-relations-batch.js";
import {
  appendMetadataRowBinds,
  itemsMetadataUpsertSql,
} from "./items-upsert-metadata-sql.js";
import type { SqlIndexDb } from "./types.js";

export async function upsertItemMetadataBatch(
  db: SqlIndexDb,
  records: IndexedItemMetadata[],
  vaultId: string,
): Promise<void> {
  const previousVaultIds = new Set<string>();
  const allItemIds = records.map((record) => record.item.id);
  for (
    let offset = 0;
    offset < allItemIds.length;
    offset += SQL_INSERT_CHUNK
  ) {
    const idChunk = allItemIds.slice(offset, offset + SQL_INSERT_CHUNK);
    const previousRows = await db.select<{ vault_id: string }>(
      `SELECT vault_id FROM items WHERE id IN (${sqlInPlaceholders(idChunk.length)})`,
      idChunk,
    );
    for (const row of previousRows) {
      if (row.vault_id !== vaultId) {
        previousVaultIds.add(row.vault_id);
      }
    }
  }

  for (
    let offset = 0;
    offset < records.length;
    offset += INDEX_SYNC_WRITE_BATCH
  ) {
    const chunk = records.slice(offset, offset + INDEX_SYNC_WRITE_BATCH);
    const itemBinds: unknown[] = [];
    const itemIds: string[] = [];
    const tagLinks: MetadataTagLink[] = [];
    const collectionLinks: MetadataCollectionLink[] = [];

    for (const record of chunk) {
      const { item } = record;
      itemIds.push(item.id);
      appendMetadataRowBinds(itemBinds, record, vaultId);
      for (const tagId of item.tag_ids) {
        tagLinks.push({ itemId: item.id, tagId });
      }
      for (const collectionId of item.collection_ids) {
        collectionLinks.push({
          itemId: item.id,
          collectionId,
          createdAt: item.created_at,
          updatedAt: item.updated_at,
        });
      }
    }

    await db.execute(itemsMetadataUpsertSql(chunk.length), itemBinds);
    await replaceItemTagsForItemsBatch(db, itemIds, tagLinks);
    await replaceItemCollectionsForItemsBatch(
      db,
      vaultId,
      itemIds,
      collectionLinks,
    );
  }
  invalidateVaultIdTitleCatalog(db, vaultId);
  for (const previousVaultId of previousVaultIds) {
    invalidateVaultIdTitleCatalog(db, previousVaultId);
  }
}
