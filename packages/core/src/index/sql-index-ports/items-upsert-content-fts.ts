import type { ItemContentUpsert } from "../../adapters/types.js";
import {
  sqlInPlaceholders,
  sqlRowPlaceholders,
} from "../sql-index-helpers.js";
import type { SqlIndexDb } from "./types.js";

export async function upsertItemContentFlagAndFts(
  db: SqlIndexDb,
  input: ItemContentUpsert,
): Promise<void> {
  const { itemId, title, description, content, hasContentFile } = input;

  await db.execute(
    "UPDATE items SET has_content_file = ? WHERE id = ?",
    [hasContentFile ? 1 : 0, itemId],
  );

  await db.execute("DELETE FROM items_fts WHERE item_id = ?", [itemId]);
  await db.execute(
    "INSERT INTO items_fts (item_id, title, description, content) VALUES (?, ?, ?, ?)",
    [itemId, title, description, content ?? ""],
  );
}

export async function upsertItemContentFlagAndFtsBatch(
  db: SqlIndexDb,
  chunk: ItemContentUpsert[],
): Promise<void> {
  const itemIds = chunk.map((input) => input.itemId);
  const hasContentBinds: unknown[] = [];
  for (const input of chunk) {
    hasContentBinds.push(input.itemId, input.hasContentFile ? 1 : 0);
  }
  await db.execute(
    `UPDATE items
           SET has_content_file = CASE id ${chunk.map(() => "WHEN ? THEN ?").join(" ")} END
           WHERE id IN (${sqlInPlaceholders(itemIds.length)})`,
    [...hasContentBinds, ...itemIds],
  );

  await db.execute(
    `DELETE FROM items_fts WHERE item_id IN (${sqlInPlaceholders(itemIds.length)})`,
    itemIds,
  );
  await db.execute(
    `INSERT INTO items_fts (item_id, title, description, content)
           VALUES ${sqlRowPlaceholders(chunk.length, 4)}`,
    chunk.flatMap((input) => [
      input.itemId,
      input.title,
      input.description,
      input.content ?? "",
    ]),
  );
}
