import type { ItemFile } from "@collector/shared";

const itemsById = new Map<string, ItemFile>();
const titlesById = new Map<string, string>();
let vaultScope: string | null = null;

export type ItemTitleEntry = {
  id: string;
  title: string;
};

/** Drop all known previews (vault switch). */
export function clearItemKnownPreview(): void {
  itemsById.clear();
  titlesById.clear();
}

/** Bind cache to the active vault; clearing when the vault id changes. */
export function bindItemKnownPreviewVault(activeVaultId: string | null): void {
  if (vaultScope === activeVaultId) {
    return;
  }
  vaultScope = activeVaultId;
  clearItemKnownPreview();
}

export function forgetKnownItem(itemId: string): void {
  itemsById.delete(itemId);
  titlesById.delete(itemId);
}

export function rememberItems(items: readonly ItemFile[]): void {
  for (const item of items) {
    itemsById.set(item.id, item);
    // Full item supersedes any title-only overlay for this id.
    titlesById.delete(item.id);
  }
}

export function rememberTitles(entries: readonly ItemTitleEntry[]): void {
  for (const entry of entries) {
    titlesById.set(entry.id, entry.title);
  }
}

export function knownItemById(itemId: string): ItemFile | null {
  return itemsById.get(itemId) ?? null;
}

export function knownTitleById(itemId: string): string | null {
  const overlay = titlesById.get(itemId);
  if (overlay !== undefined) {
    return overlay;
  }
  return itemsById.get(itemId)?.title ?? null;
}
