import type { ItemContentUpsert } from "../../adapters/types.js";
import {
  serializeMetadata,
  sqlInPlaceholders,
  sqlRowPlaceholders,
} from "../sql-index-helpers.js";
import type { SqlIndexDb } from "./types.js";

type ItemContentUpsertWithSourceRef = ItemContentUpsert & {
  sourceRef: NonNullable<ItemContentUpsert["sourceRef"]>;
};

export async function upsertItemContentSourceRef(
  db: SqlIndexDb,
  itemId: string,
  sourceRef: NonNullable<ItemContentUpsert["sourceRef"]>,
): Promise<void> {
  await db.execute("DELETE FROM source_refs WHERE item_id = ?", [itemId]);
  await db.execute(
    "DELETE FROM source_refs WHERE plugin_id = ? AND external_id = ?",
    [sourceRef.plugin_id, sourceRef.external_id],
  );
  await db.execute(
    `INSERT INTO source_refs (
            id, item_id, plugin_id, external_id, synced_at, metadata_json
          ) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      itemId,
      sourceRef.plugin_id,
      sourceRef.external_id,
      sourceRef.synced_at ?? null,
      serializeMetadata(sourceRef.metadata ?? {}),
    ],
  );
}

export async function upsertItemContentSourceRefsBatch(
  db: SqlIndexDb,
  chunk: ItemContentUpsert[],
): Promise<void> {
  const inputsWithSourceRefs = chunk.filter(
    (input): input is ItemContentUpsertWithSourceRef =>
      input.sourceRef !== null,
  );
  if (inputsWithSourceRefs.length === 0) {
    return;
  }

  await db.execute(
    `DELETE FROM source_refs WHERE item_id IN (${sqlInPlaceholders(inputsWithSourceRefs.length)})`,
    inputsWithSourceRefs.map((input) => input.itemId),
  );
  await db.execute(
    `DELETE FROM source_refs
           WHERE (plugin_id, external_id) IN (${sqlRowPlaceholders(inputsWithSourceRefs.length, 2)})`,
    inputsWithSourceRefs.flatMap((input) => [
      input.sourceRef.plugin_id,
      input.sourceRef.external_id,
    ]),
  );

  const latestByExternalRef = new Map<string, ItemContentUpsertWithSourceRef>();
  for (const input of inputsWithSourceRefs) {
    latestByExternalRef.set(
      `${input.sourceRef.plugin_id}\u0000${input.sourceRef.external_id}`,
      input,
    );
  }
  const sourceRefInputs = [...latestByExternalRef.values()];
  await db.execute(
    `INSERT INTO source_refs (
            id, item_id, plugin_id, external_id, synced_at, metadata_json
          ) VALUES ${sqlRowPlaceholders(sourceRefInputs.length, 6)}`,
    sourceRefInputs.flatMap((input) => [
      crypto.randomUUID(),
      input.itemId,
      input.sourceRef.plugin_id,
      input.sourceRef.external_id,
      input.sourceRef.synced_at ?? null,
      serializeMetadata(input.sourceRef.metadata ?? {}),
    ]),
  );
}
