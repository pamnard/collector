import type { IndexedItemMetadata } from "../../adapters/types.js";
import { upsertItemMetadataBatch } from "./items-upsert-metadata-batch.js";
import { upsertItemMetadataSingle } from "./items-upsert-metadata-single.js";
import type { SqlIndexDb } from "./types.js";

export function createItemsUpsertMetadata(db: SqlIndexDb) {
  return {
    async upsertItemMetadata(
      record: IndexedItemMetadata,
      vaultId: string,
    ): Promise<void> {
      await upsertItemMetadataSingle(db, record, vaultId);
    },

    async upsertItemMetadataBatch(
      records: IndexedItemMetadata[],
      vaultId: string,
    ): Promise<void> {
      await upsertItemMetadataBatch(db, records, vaultId);
    },
  };
}
