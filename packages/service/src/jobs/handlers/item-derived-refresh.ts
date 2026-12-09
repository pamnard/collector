import {
  itemMarkdownPath,
  runItemDerivedLocalizeRefresh,
  type VaultContext,
} from "@collector/core";
import {
  folderPathFromItemPath,
  itemDerivedRefreshIdempotencyKey,
  itemDerivedRefreshJobType,
  type ItemDerivedRefreshJobPayload,
} from "@collector/shared";
import type { JobQueue, EnqueueResult } from "../job-queue.js";
import type { TypedJobHandler } from "../job-registry.js";
import type { JobHandlerResult } from "../job-types.js";
import type { VaultPresentationChangedPayload } from "../../vault-presentation-changed.js";
import type { LocalizeItemRemoteDisplayAssets } from "../../localize-item-remote-display-assets.js";
import {
  handleFullIndexUpsert,
  handleMediaOnlyLocalize,
  handleMissingDocument,
} from "./item-derived-refresh-branches.js";

export type ItemDerivedRefreshEnqueueInput = ItemDerivedRefreshJobPayload;

export function createItemDerivedRefreshHandler(deps: {
  getContext: () => VaultContext;
  localizeRemoteDisplayAssets: LocalizeItemRemoteDisplayAssets;
  onVaultPresentationChanged?: (
    payload: VaultPresentationChangedPayload,
  ) => void;
}): TypedJobHandler<typeof itemDerivedRefreshJobType.payload> {
  return async (job): Promise<JobHandlerResult> => {
    const payload = job.payload;
    const ctx = deps.getContext();
    const folderPath = folderPathFromItemPath(payload.itemId);

    const localizeOutcome = await runItemDerivedLocalizeRefresh(
      ctx,
      {
        vaultId: payload.vaultId,
        vaultPath: payload.vaultPath,
        itemId: payload.itemId,
        contentRevision: payload.contentRevision,
        fileMtimeMs: payload.fileMtimeMs,
        itemUrl: payload.itemUrl,
      },
      deps.localizeRemoteDisplayAssets,
    );

    const docPath = itemMarkdownPath(payload.vaultPath, payload.itemId);
    if (!(await ctx.fs.exists(docPath))) {
      // Item deleted before worker ran: release any remaining index tags (#935).
      await handleMissingDocument({ ctx, payload });
      return { status: "ok" };
    }

    const fileStat = await ctx.fs.stat(docPath);
    if (fileStat.mtimeMs === null) {
      throw new Error(
        `itemDerivedRefresh: missing file mtime for ${payload.itemId}`,
      );
    }

    if (localizeOutcome === "markdown" || localizeOutcome === "media") {
      deps.onVaultPresentationChanged?.({
        vaultId: payload.vaultId,
        kind: "itemUpserted",
        itemId: payload.itemId,
        folderPath,
      });
    }

    if (localizeOutcome === "media") {
      await handleMediaOnlyLocalize({
        ctx,
        payload,
        folderPath,
        deps,
      });
      return { status: "ok" };
    }

    await handleFullIndexUpsert({
      ctx,
      payload,
      folderPath,
      docPath,
      fileMtimeMs: fileStat.mtimeMs,
      deps,
    });

    return { status: "ok" };
  };
}

export function enqueueItemDerivedRefresh(
  queue: JobQueue,
  payload: ItemDerivedRefreshJobPayload,
): Promise<EnqueueResult> {
  return queue.enqueue({
    type: "itemDerivedRefresh",
    payload,
    idempotencyKey: itemDerivedRefreshIdempotencyKey(payload),
  });
}
