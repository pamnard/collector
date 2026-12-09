import {
  parseDocumentMarkdown,
  partitionDocumentFrontmatter,
  upsertItemIndexFromVault,
  pruneReleasedTagsAfterIndexRefresh,
  releasedTagIdsFromChange,
  type VaultContext,
} from "@collector/core";
import type { ItemDerivedRefreshJobPayload } from "@collector/shared";
import type { VaultPresentationChangedPayload } from "../../vault-presentation-changed.js";

export function contentRevisionFromDocumentMarkdown(raw: string): number | null {
  const { known } = partitionDocumentFrontmatter(
    parseDocumentMarkdown(raw).frontmatter,
  );
  return known.content_revision ?? null;
}

export type ItemDerivedRefreshBranchDeps = {
  onVaultPresentationChanged?: (
    payload: VaultPresentationChangedPayload,
  ) => void;
};

export async function handleMissingDocument(options: {
  ctx: VaultContext;
  payload: ItemDerivedRefreshJobPayload;
}): Promise<void> {
  const { ctx, payload } = options;
  const { releasedTagIds } = await upsertItemIndexFromVault(
    ctx,
    payload.vaultPath,
    payload.vaultId,
    payload.itemId,
    payload.contentRevision,
    payload.fileMtimeMs,
    {
      previousTagIds: payload.previousTagIds,
    },
  );
  await pruneReleasedTagsAfterIndexRefresh(
    ctx,
    payload.vaultPath,
    payload.vaultId,
    releasedTagIds,
  );
}

export async function handleMediaOnlyLocalize(options: {
  ctx: VaultContext;
  payload: ItemDerivedRefreshJobPayload;
  folderPath: string;
  deps: ItemDerivedRefreshBranchDeps;
}): Promise<void> {
  const { ctx, payload, folderPath, deps } = options;
  // Media-only localize already ran syncIndexItemsFromFilesystem. Still
  // prune tags released on the write path — pin may have updated
  // item_tags before this job, and skipping upsert would leave orphans (#948).
  if (payload.previousTagIds !== undefined) {
    const [existingItem] = await ctx.index.listItemFilesByIds(
      payload.vaultId,
      [payload.itemId],
    );
    const releasedTagIds = releasedTagIdsFromChange(
      payload.previousTagIds,
      existingItem?.tag_ids ?? [],
    );
    await pruneReleasedTagsAfterIndexRefresh(
      ctx,
      payload.vaultPath,
      payload.vaultId,
      releasedTagIds,
    );
  }
  deps.onVaultPresentationChanged?.({
    vaultId: payload.vaultId,
    kind: "itemDerivedComplete",
    itemId: payload.itemId,
    folderPath,
  });
}

export async function handleFullIndexUpsert(options: {
  ctx: VaultContext;
  payload: ItemDerivedRefreshJobPayload;
  folderPath: string;
  docPath: string;
  fileMtimeMs: number;
  deps: ItemDerivedRefreshBranchDeps;
}): Promise<void> {
  const { ctx, payload, folderPath, docPath, fileMtimeMs, deps } = options;
  // Use on-disk content_revision (may have been bumped by localize). Passing
  // the job's pre-localize revision after a pin that advanced the index
  // would make upsertItemIndexFromVault return stale and skip FTS.
  const raw = await ctx.fs.readText(docPath);
  const contentRevision =
    contentRevisionFromDocumentMarkdown(raw) ?? payload.contentRevision;

  // Upsert from vault bytes (itemFileFromDocumentMarkdown ensures missing
  // catalog tags). Do not call strict readItemFile — unresolved FM tags
  // would brick the job before repair.
  const { releasedTagIds } = await upsertItemIndexFromVault(
    ctx,
    payload.vaultPath,
    payload.vaultId,
    payload.itemId,
    contentRevision,
    fileMtimeMs,
    {
      previousTagIds: payload.previousTagIds,
    },
  );

  await pruneReleasedTagsAfterIndexRefresh(
    ctx,
    payload.vaultPath,
    payload.vaultId,
    releasedTagIds,
  );

  deps.onVaultPresentationChanged?.({
    vaultId: payload.vaultId,
    kind: "itemDerivedComplete",
    itemId: payload.itemId,
    folderPath,
  });
}
