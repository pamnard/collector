import {
  sqlCollectionStubPlaceholders,
  sqlInPlaceholders,
  SQL_INSERT_CHUNK,
  sqlRowPlaceholders,
} from "../sql-index-helpers.js";
import type { SqlIndexDb } from "./types.js";

export type MetadataTagLink = { itemId: string; tagId: string };

export type MetadataCollectionLink = {
  itemId: string;
  collectionId: string;
  createdAt: string;
  updatedAt: string;
};

export async function replaceItemTagsForItemsBatch(
  db: SqlIndexDb,
  itemIds: string[],
  tagLinks: MetadataTagLink[],
): Promise<void> {
  await db.execute(
    `DELETE FROM item_tags WHERE item_id IN (${sqlInPlaceholders(itemIds.length)})`,
    itemIds,
  );
  for (
    let linkOffset = 0;
    linkOffset < tagLinks.length;
    linkOffset += SQL_INSERT_CHUNK
  ) {
    const links = tagLinks.slice(linkOffset, linkOffset + SQL_INSERT_CHUNK);
    await db.execute(
      `INSERT INTO item_tags (item_id, tag_id) VALUES ${sqlRowPlaceholders(links.length, 2)}`,
      links.flatMap((link) => [link.itemId, link.tagId]),
    );
  }
}

export async function replaceItemCollectionsForItemsBatch(
  db: SqlIndexDb,
  vaultId: string,
  itemIds: string[],
  collectionLinks: MetadataCollectionLink[],
): Promise<void> {
  await db.execute(
    `DELETE FROM item_collections WHERE item_id IN (${sqlInPlaceholders(itemIds.length)})`,
    itemIds,
  );
  for (
    let linkOffset = 0;
    linkOffset < collectionLinks.length;
    linkOffset += SQL_INSERT_CHUNK
  ) {
    const links = collectionLinks.slice(
      linkOffset,
      linkOffset + SQL_INSERT_CHUNK,
    );
    await db.execute(
      `INSERT INTO collections (
              id, vault_id, parent_id, name, description, created_at, updated_at
            ) VALUES ${sqlCollectionStubPlaceholders(links.length)}
            ON CONFLICT(id) DO NOTHING`,
      links.flatMap((link) => [
        link.collectionId,
        vaultId,
        link.collectionId,
        link.createdAt,
        link.updatedAt,
      ]),
    );
    await db.execute(
      `INSERT INTO item_collections (item_id, collection_id)
             VALUES ${sqlRowPlaceholders(links.length, 2)}`,
      links.flatMap((link) => [link.itemId, link.collectionId]),
    );
  }
}
