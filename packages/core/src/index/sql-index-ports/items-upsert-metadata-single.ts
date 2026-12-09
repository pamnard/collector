import type { IndexedItemMetadata } from "../../adapters/types.js";
import { invalidateVaultIdTitleCatalog } from "../../links/vault-id-title-catalog.js";
import {
  replaceItemCollections,
  replaceItemTags,
} from "../sql-index-helpers.js";
import {
  appendMetadataRowBinds,
  itemsMetadataUpsertSql,
} from "./items-upsert-metadata-sql.js";
import type { SqlIndexDb } from "./types.js";

export async function upsertItemMetadataSingle(
  db: SqlIndexDb,
  record: IndexedItemMetadata,
  vaultId: string,
): Promise<void> {
  const { item } = record;

  const previous = await db.select<{ vault_id: string }>(
    "SELECT vault_id FROM items WHERE id = ?",
    [item.id],
  );

  // No multi-statement BEGIN/COMMIT across pooled executes (#49/#77).
  const binds: unknown[] = [];
  appendMetadataRowBinds(binds, record, vaultId);
  await db.execute(itemsMetadataUpsertSql(1), binds);

  await replaceItemTags(db, item.id, item.tag_ids);
  await replaceItemCollections(
    db,
    item.id,
    vaultId,
    item.collection_ids,
    item.created_at,
    item.updated_at,
  );

  // FTS document is written only by upsertItemContent after the content read.
  // ON CONFLICT may change vault_id — invalidate both previous and new vault.
  invalidateVaultIdTitleCatalog(db, vaultId);
  const previousVaultId = previous[0]?.vault_id;
  if (previousVaultId !== undefined && previousVaultId !== vaultId) {
    invalidateVaultIdTitleCatalog(db, previousVaultId);
  }
}
