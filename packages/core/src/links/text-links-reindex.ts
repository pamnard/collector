import type { SqlSelector } from "../index/sql-index.js";
import type { TextLinkResolveContext } from "./resolve-text-links.js";
import { loadVaultIdTitleCatalog } from "./vault-id-title-catalog.js";

/** Shared vault id/title lookups for text-link resolve (#708). */
export type TextLinkCatalogIndexes = {
  idExists: (itemId: string) => boolean;
  idsByTitle: (title: string) => string[];
  titleById: (itemId: string) => string | null;
};

type CatalogItem = { id: string; title: string };

/**
 * Cache indexes against frozen catalog arrays from loadVaultIdTitleCatalog.
 * Mutable test arrays are not cached (Object.isFrozen check).
 */
const indexesByFrozenCatalog = new WeakMap<
  ReadonlyArray<CatalogItem>,
  TextLinkCatalogIndexes
>();

function buildTextLinkCatalogIndexes(
  items: ReadonlyArray<CatalogItem>,
): TextLinkCatalogIndexes {
  const idSet = new Set<string>();
  const titleToIds = new Map<string, string[]>();
  const idToTitle = new Map<string, string>();
  for (const item of items) {
    idSet.add(item.id);
    idToTitle.set(item.id, item.title);
    const list = titleToIds.get(item.title);
    if (list) {
      list.push(item.id);
    } else {
      titleToIds.set(item.title, [item.id]);
    }
  }
  return {
    idExists: (id) => idSet.has(id),
    idsByTitle: (title) => titleToIds.get(title) ?? [],
    titleById: (id) => idToTitle.get(id) ?? null,
  };
}

/** Build catalog id/title indexes once; reuse across sourceItemId values. */
export function textLinkCatalogIndexesFromItems(
  items: ReadonlyArray<CatalogItem>,
): TextLinkCatalogIndexes {
  if (Object.isFrozen(items)) {
    const cached = indexesByFrozenCatalog.get(items);
    if (cached) {
      return cached;
    }
    const indexes = buildTextLinkCatalogIndexes(items);
    indexesByFrozenCatalog.set(items, indexes);
    return indexes;
  }
  return buildTextLinkCatalogIndexes(items);
}

/** Bind a source item id onto shared catalog indexes. */
export function textLinkResolveContextFromIndexes(
  sourceItemId: string,
  indexes: TextLinkCatalogIndexes,
): TextLinkResolveContext {
  return {
    sourceItemId,
    idExists: indexes.idExists,
    idsByTitle: indexes.idsByTitle,
  };
}

/** Build resolve maps from a light id/title catalog (no full ItemFile load). */
export function textLinkResolveContextFromItems(
  sourceItemId: string,
  items: ReadonlyArray<CatalogItem>,
): TextLinkResolveContext {
  return textLinkResolveContextFromIndexes(
    sourceItemId,
    textLinkCatalogIndexesFromItems(items),
  );
}

export async function buildTextLinkResolveContext(
  db: SqlSelector,
  sourceItemId: string,
): Promise<TextLinkResolveContext | null> {
  const sourceRows = await db.select<{ vault_id: string }>(
    "SELECT vault_id FROM items WHERE id = ?",
    [sourceItemId],
  );
  const vaultId = sourceRows[0]?.vault_id;
  if (!vaultId) {
    return null;
  }

  const rows = await loadVaultIdTitleCatalog(db, vaultId);
  return textLinkResolveContextFromItems(sourceItemId, rows);
}
