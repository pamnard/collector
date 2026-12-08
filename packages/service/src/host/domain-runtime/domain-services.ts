import {
  buildFtsMatchQuery,
  buildMetadataFtsMatchQuery,
  resolveItemThumbnailPathsProgressive,
  type SqlVaultIndexStore,
  type IndexSyncProgress,
} from "@collector/core";
import { normalizeMarkdown } from "@collector/core/node";
import type { createAppSettingsService } from "../../app-settings.js";
import type { createDashboardSnapshotService } from "../../dashboard-snapshot.js";
import type { createVaultPresentationChangedStore } from "../../vault-presentation-changed.js";
import type { createItemEmbeddingsService } from "../../embeddings/item-embeddings-service.js";
import type { JobQueue } from "../../jobs/job-queue.js";
import type { createJobPermanentFailureStore } from "../../job-permanent-failure.js";
import { createItemsSearchService } from "../../items-search.js";
import { createTagsFoldersService } from "../../tags-folders.js";
import { createMediaCoverService } from "../../media-cover.js";
import { readCoverPixelSize } from "../../cover-pixel-size.js";
import { createVaultsService } from "../../vaults.js";
import { enqueueGenerateCover, cancelPendingGenerateCoversForItem } from "../../jobs/handlers/generate-cover.js";
import { waitForJobTerminal } from "../../jobs/job-wait.js";
import { enqueueItemDerivedRefreshWithFailureReporting } from "./item-derived-refresh-enqueue.js";
import { enqueueItemExtractAutoWithFailureReporting } from "./item-extract-auto-enqueue.js";

export interface DomainServicesDeps {
  dataDir: string;
  ensureInitialized: () => Promise<void>;
  getContext: () => import("@collector/core").VaultContext;
  getIndex: () => SqlVaultIndexStore;
  itemEmbeddings: ReturnType<typeof createItemEmbeddingsService>;
  appSettings: ReturnType<typeof createAppSettingsService>;
  dashboardSnapshot: ReturnType<typeof createDashboardSnapshotService>;
  vaultFsWatcher: { stop: () => Promise<void> };
  vaultSync: {
    syncedVaultIds: Set<string>;
    watcherDisabledVaultIds: Set<string>;
    kickoffVaultIndexSync: (vaultId: string, vaultPath: string) => void;
    addVaultSyncListener: (
      vaultId: string,
      listener: {
        onBatch?: (p: IndexSyncProgress) => void;
        onComplete?: () => void;
      },
    ) => () => void;
  };
  runExclusiveVaultMutation: <T>(fn: () => Promise<T>) => Promise<T>;
  vaultPresentationChanged: ReturnType<typeof createVaultPresentationChangedStore>;
  requireJobs: () => JobQueue;
  jobPermanentFailure: ReturnType<typeof createJobPermanentFailureStore>;
}

export interface DomainServices {
  vaults: ReturnType<typeof createVaultsService>;
  itemsSearch: ReturnType<typeof createItemsSearchService>;
  tagsFolders: ReturnType<typeof createTagsFoldersService>;
  mediaCover: ReturnType<typeof createMediaCoverService>;
  buildSearchFtsQuery: (userQuery: string, vaultId: string) => string | null;
}

export function createDomainServices(deps: DomainServicesDeps): DomainServices {
  function isVaultFtsReady(vaultId: string): boolean {
    return deps.vaultSync.syncedVaultIds.has(vaultId);
  }

  function buildSearchFtsQuery(userQuery: string, vaultId: string): string | null {
    const trimmed = userQuery.trim();
    if (!trimmed) {
      return null;
    }
    if (isVaultFtsReady(vaultId)) {
      return buildFtsMatchQuery(trimmed);
    }
    return buildMetadataFtsMatchQuery(trimmed);
  }

  const vaults = createVaultsService({
    ensureInitialized: deps.ensureInitialized,
    getDataDir: () => deps.dataDir,
    getContext: deps.getContext,
    ensureAppSettings: () => deps.appSettings.ensureAppSettings(),
    updateAppSettings: (patch) => deps.appSettings.updateAppSettings(patch),
    clearDashboardSnapshot: () => deps.dashboardSnapshot.clearDashboardSnapshot(),
    stopVaultFilesystemWatcher: () => deps.vaultFsWatcher.stop(),
    enableVaultWatcher: (vaultId) => {
      deps.vaultSync.watcherDisabledVaultIds.delete(vaultId);
    },
  });

  const itemsSearch = createItemsSearchService({
    resolveActiveVault: () => vaults.resolveActiveVault(),
    getContext: deps.getContext,
    getIndex: deps.getIndex,
    kickoffVaultIndexSync: deps.vaultSync.kickoffVaultIndexSync,
    buildSearchFtsQuery,
    addVaultSyncListener: deps.vaultSync.addVaultSyncListener,
    onVaultPresentationChanged: (payload) =>
      deps.vaultPresentationChanged.notify(payload),
    findSimilarItems: (itemId, limit) =>
      deps.itemEmbeddings.findSimilarItems(itemId, limit),
    suggestItemFolderMoves: (itemId, limit, candidateFolderPaths) =>
      deps.itemEmbeddings.suggestItemFolderMoves(
        itemId,
        limit,
        candidateFolderPaths,
      ),
    normalizeMarkdown,
    enqueueItemDerivedRefresh: (input) =>
      enqueueItemDerivedRefreshWithFailureReporting(
        {
          requireJobs: deps.requireJobs,
          jobPermanentFailure: deps.jobPermanentFailure,
        },
        input,
      ),
    enqueueItemExtractAuto: (input) =>
      enqueueItemExtractAutoWithFailureReporting(
        {
          requireJobs: deps.requireJobs,
          jobPermanentFailure: deps.jobPermanentFailure,
        },
        input,
      ),
  });

  const tagsFolders = createTagsFoldersService({
    resolveActiveVault: () => vaults.resolveActiveVault(),
    getContext: deps.getContext,
    kickoffVaultIndexSync: deps.vaultSync.kickoffVaultIndexSync,
    addVaultSyncListener: deps.vaultSync.addVaultSyncListener,
    runExclusiveVaultMutation: deps.runExclusiveVaultMutation,
    onVaultPresentationChanged: (payload) =>
      deps.vaultPresentationChanged.notify(payload),
  });

  const mediaCover = createMediaCoverService({
    resolveActiveVault: () => vaults.resolveActiveVault(),
    getContext: deps.getContext,
    enqueueGenerateCover: (input) => enqueueGenerateCover(deps.requireJobs(), input),
    waitForCoverJob: (jobId) => waitForJobTerminal(deps.requireJobs(), jobId),
    cancelPendingGenerateCoversForItem: (vaultId, itemId) =>
      cancelPendingGenerateCoversForItem(deps.requireJobs(), vaultId, itemId),
    resolveThumbnailPathsProgressive: (vaultPath, items, options) =>
      resolveItemThumbnailPathsProgressive(
        deps.getContext().fs,
        vaultPath,
        items,
        options,
      ),
    readCoverPixelSize,
    onVaultPresentationChanged: (payload) =>
      deps.vaultPresentationChanged.notify(payload),
  });

  return {
    vaults,
    itemsSearch,
    tagsFolders,
    mediaCover,
    buildSearchFtsQuery,
  };
}
