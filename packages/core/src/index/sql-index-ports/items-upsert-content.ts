import type { ItemContentUpsert } from "../../adapters/types.js";
import { INDEX_SYNC_WRITE_BATCH } from "../../util/concurrency.js";
import {
  upsertItemContentFlagAndFts,
  upsertItemContentFlagAndFtsBatch,
} from "./items-upsert-content-fts.js";
import {
  upsertItemContentSourceRef,
  upsertItemContentSourceRefsBatch,
} from "./items-upsert-content-source-refs.js";
import type { SqlIndexDb } from "./types.js";

export function createItemsUpsertContent(db: SqlIndexDb) {
  return {
    async upsertItemContent(input: ItemContentUpsert): Promise<void> {
      await upsertItemContentFlagAndFts(db, input);
      if (input.sourceRef) {
        await upsertItemContentSourceRef(db, input.itemId, input.sourceRef);
      }
    },

    async upsertItemContentBatch(inputs: ItemContentUpsert[]): Promise<void> {
      for (
        let offset = 0;
        offset < inputs.length;
        offset += INDEX_SYNC_WRITE_BATCH
      ) {
        const chunk = inputs.slice(offset, offset + INDEX_SYNC_WRITE_BATCH);
        await upsertItemContentFlagAndFtsBatch(db, chunk);
        await upsertItemContentSourceRefsBatch(db, chunk);
      }
    },
  };
}
