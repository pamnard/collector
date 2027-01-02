/**
 * Sole domain runtime for vault-index sync / watcher / SQLite (#328).
 *
 * Service host (desktop wire, CLI, MCP) composes this once. UI is a thin
 * client over the host — do not re-create sync/watcher orchestration in the UI.
 */

import {
  countVaultEmbeddingCoverage,
  createAsyncQueue,
  SqlVaultIndexStore,
  migrateLegacyUnifiedProfileLayout,
} from "@collector/core";
import { NodeFileSystemAdapter } from "@collector/core/node";
import {
  refreshEmbeddingsJobPayloadSchema,
  refreshEmbeddingsJobType,
  type AppLocale,
  type CollectorProfileLayout,
} from "@collector/shared";

import { detectSystemLocale } from "./system-locale.js";
import { createAppSettingsService } from "../app-settings.js";
import {
  createCredentialsService,
  createOsKeychainBackend,
} from "../credentials.js";
import { createCollectorIndexBoot } from "../index-boot.js";
import { createDashboardSnapshotService } from "../dashboard-snapshot.js";
import { createItemEmbeddingsService } from "../embeddings/item-embeddings-service.js";
import { createEmbeddingReconcileScheduler } from "../embeddings/embedding-reconcile-scheduler.js";
import { createVaultPresentationChangedStore } from "../vault-presentation-changed.js";
import { generateCoverFromMedia, generateCoverFromMediaPath } from "./node-cover.js";
import { NodeSqliteExecutor } from "./node-sql.js";
import { createNodeVaultFilesystemWatcher } from "./vault-fs-watcher.js";
import { createVaultLayoutGuardRunner } from "../vault-layout-guard-runner.js";
import {
  createHostJobRegistry,
  createJobQueue,
  type JobQueue,
} from "../jobs/job-queue.js";
import { emptyStatusCounts } from "../jobs/job-store-types.js";
import { createJobPermanentFailureStore } from "../job-permanent-failure.js";
import { phaseBHandlerBindings } from "../jobs/phase-b-bindings.js";
import {
  createVaultIndexSyncHandler,
  enqueueVaultIndexSync,
} from "../jobs/handlers/vault-index-sync.js";
import {
  createReindexVaultBatchHandler,
  enqueueReindexVaultBatch,
} from "../jobs/handlers/reindex-vault-batch.js";
import {
  createRefreshEmbeddingsHandler,
  enqueueRefreshEmbeddings,
} from "../jobs/handlers/refresh-embeddings.js";
import {
  createItemDerivedRefreshHandler,
} from "../jobs/handlers/item-derived-refresh.js";
import {
  createTagCatalogPruneHandler,
  enqueueTagCatalogPrune,
} from "../jobs/handlers/tag-catalog-prune.js";
import {
  createItemExtractAutoHandler,
} from "../jobs/handlers/item-extract-auto.js";
import {
  createGenerateCoverHandler,
} from "../jobs/handlers/generate-cover.js";
import {
  createDropImportBatchHandler,
} from "../jobs/handlers/drop-import-batch.js";
import { createImportFolderHandler } from "../jobs/handlers/import-folder.js";
import { createExportItemPdfHandler } from "../jobs/handlers/export-item-pdf.js";
import { createBuildItemPrintHtml } from "../export/build-item-print-document.js";
import { configureExportItemPdfStore } from "../export/export-item-pdf-store.js";
import {
  assertPlaywrightChromiumReady,
  createPlaywrightHtmlToPdf,
} from "../export/html-to-pdf.js";
import { createLocalizeItemRemoteDisplayAssets } from "../localize-item-remote-display-assets.js";
import {
  enqueueJobWithFailureReporting,
  reportEnqueueFailure,
} from "../job-permanent-failure.js";
import { createVaultIndexSyncStatusStore } from "../sync-status.js";
import {
  createDerivedCatchUpStatusRefresher,
  createDerivedCatchUpStatusStore,
} from "../derived-catch-up-status.js";
import { createDomainServices } from "./domain-runtime/domain-services.js";
import { enqueueItemDerivedRefreshWithFailureReporting } from "./domain-runtime/item-derived-refresh-enqueue.js";
import { createDropImportRuntime } from "./domain-runtime/drop-import.js";
import { createExportItemPdfRuntime } from "./domain-runtime/export-item-pdf.js";
import { createWaitDerivedRuntime } from "./domain-runtime/wait-derived.js";
import { createSyncPluginRuntime } from "./domain-runtime/sync-plugins.js";
import { createExtractPluginRegistry } from "../extract-plugin-registry.js";
import { createExtractAutoAttemptStore } from "../extract/extract-auto-attempt-store.js";
import { createInstagramExtractorPlugin } from "../extract/instagram/instagram-extractor-plugin.js";
import { createPinterestExtractorPlugin } from "../extract/pinterest/pinterest-extractor-plugin.js";
import { createRedditExtractorPlugin } from "../extract/reddit/reddit-extractor-plugin.js";
import { createTwitterExtractorPlugin } from "../extract/twitter/twitter-extractor-plugin.js";
import { createYoutubeExtractorPlugin } from "../extract/youtube/youtube-extractor-plugin.js";
import {
  createVaultSyncController,
  type VaultSyncController,
} from "./domain-runtime/vault-sync-controller.js";
import type {
  ServiceDomainRuntime,
  ServiceDomainRuntimeOptions,
} from "./domain-runtime/types.js";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

export type { ServiceDomainRuntime, ServiceDomainRuntimeOptions } from "./domain-runtime/types.js";

export function createServiceDomainRuntime(
  layout: CollectorProfileLayout,
  options: ServiceDomainRuntimeOptions = {},
): ServiceDomainRuntime {
  const fs = new NodeFileSystemAdapter();
  const { dataDir, configDir, indexDbPath: dbPath, jobsDbPath } = layout;

  const vaultIndexSyncStatus = createVaultIndexSyncStatusStore();
  const derivedCatchUpStatus = createDerivedCatchUpStatusStore();
  const vaultPresentationChanged = createVaultPresentationChangedStore();
  const jobPermanentFailure = createJobPermanentFailureStore();
  let runtimeClosed = false;
  let jobsQueue: JobQueue | null = null;

  function requireJobs(): JobQueue {
    if (!jobsQueue) {
      throw new Error("Job queue is not open");
    }
    return jobsQueue;
  }

  const jobs: JobQueue = {
    enqueue: (input) => requireJobs().enqueue(input),
    cancel: (id) => requireJobs().cancel(id),
    cancelPendingByIdempotencyKeyPrefix: (prefix) =>
      requireJobs().cancelPendingByIdempotencyKeyPrefix(prefix),
    getJob: (id) => requireJobs().getJob(id),
    findByIdempotencyKey: (key) => requireJobs().findByIdempotencyKey(key),
    findLatestByIdempotencyKeyPrefix: (prefix) =>
      requireJobs().findLatestByIdempotencyKeyPrefix(prefix),
    stats: () => requireJobs().stats(),
    start: () => requireJobs().start(),
    stop: () => requireJobs().stop(),
  };

  const vaultsHolder: {
    current: ReturnType<typeof createDomainServices>["vaults"] | null;
  } = { current: null };

  // Fail-fast stubs until createVaultSyncController assigns real impl (same as pre-modularization).
  let forceVaultIndexResync: VaultSyncController["forceVaultIndexResync"] = () => {
    throw new Error("forceVaultIndexResync not initialized");
  };
  let resetOnUnhealthyRebuild: VaultSyncController["resetOnUnhealthyRebuild"] =
    async () => {
      throw new Error("resetOnUnhealthyRebuild not initialized");
    };

  const vaultLayoutGuard = createVaultLayoutGuardRunner({
    getContext: () => getContext(),
    onComplete: (vaultId, vaultPath) => {
      forceVaultIndexResync(vaultId, vaultPath, {
        restartWatcher: false,
      });
    },
    onError: (vaultId, error) => {
      console.error("[collector] vault layout guard failed:", vaultId, error);
    },
  });

  const vaultFsWatcher = createNodeVaultFilesystemWatcher({
    getContext: () => getContext(),
    getActiveVaultId: () =>
      vaultsHolder.current?.getActiveVaultEntry()?.meta.id ?? null,
    enqueueReindexVaultBatch: (payload) =>
      enqueueReindexVaultBatch(requireJobs(), payload),
    forceVaultIndexResync: (vaultId, vaultPath) => {
      forceVaultIndexResync(vaultId, vaultPath);
    },
    onEnqueueFailure: (error) => {
      reportEnqueueFailure(jobPermanentFailure, "reindexVaultBatch", error);
    },
  });

  let detectedLocale: AppLocale | undefined;
  const systemLocale = (): AppLocale => (detectedLocale ??= detectSystemLocale());

  const appSettings = createAppSettingsService({
    fs,
    ensureConfigDir: async () => {
      await mkdir(configDir, { recursive: true });
      return configDir;
    },
    isDevMock: () => false,
    readLegacySettings: () => ({}),
    readDevMockSettings: () => null,
    writeDevMockSettings: () => {
      throw new Error("dev mock settings are not supported in service host");
    },
    detectSystemLocale: systemLocale,
  });

  const getLocale = (): AppLocale =>
    appSettings.getAppSettingsSync()?.locale ?? systemLocale();

  const dashboardSnapshot = createDashboardSnapshotService({
    fs,
    ensureConfigDir: async () => {
      await mkdir(configDir, { recursive: true });
      return configDir;
    },
    isDevMock: () => false,
    readDevMockSnapshot: () => null,
    writeDevMockSnapshot: () => {
      throw new Error("dev mock snapshot is not supported in service host");
    },
  });

  const indexBoot = createCollectorIndexBoot({
    prepareEnvironment: async () => {
      await mkdir(dataDir, { recursive: true });
      await mkdir(configDir, { recursive: true });
      await migrateLegacyUnifiedProfileLayout(fs, layout);
    },
    openSql: () => NodeSqliteExecutor.open(dbPath),
    onUnhealthyRebuildStart: async () => {
      await resetOnUnhealthyRebuild();
      vaultsHolder.current?.clearActiveVault();
      await vaultFsWatcher.stop();
      vaultIndexSyncStatus.set({
        vaultId: null,
        status: "rebuilding",
        progress: null,
        metadataReady: false,
        ftsReady: false,
      });
      await dashboardSnapshot.clearDashboardSnapshot();
    },
    onUnhealthyRebuildFinally: () => {
      if (vaultIndexSyncStatus.get().status === "rebuilding") {
        vaultIndexSyncStatus.set({
          vaultId: null,
          status: "idle",
          progress: null,
          metadataReady: false,
          ftsReady: false,
        });
      }
    },
  });

  function getIndex(): SqlVaultIndexStore {
    return new SqlVaultIndexStore(requireSqlSession());
  }

  function requireSqlSession() {
    const session = indexBoot.getSql();
    if (!session || !indexBoot.isHealthy()) {
      throw new Error("Collector database is not initialized");
    }
    return session;
  }

  const itemEmbeddings = createItemEmbeddingsService({
    getDb: requireSqlSession,
    cacheDir: join(dataDir, "transformers-cache"),
    ...options.embeddings,
    resolveActiveVaultId: () =>
      vaultsHolder.current?.getActiveVaultEntry()?.meta.id ?? null,
  });

  async function enqueueEmbeddingRefresh(
    vaultId: string,
    inputs: import("@collector/core").ItemEmbeddingRefreshInput[],
  ): Promise<void> {
    if (inputs.length === 0) {
      return;
    }
    // The index stays the source of truth: reconcile picks these items up
    // once the model is installed.
    if (!itemEmbeddings.model.isReady()) {
      await itemEmbeddings.deferRefresh(inputs);
      // The model may have become ready meanwhile; its catch-up tick could
      // already have passed, so enqueue normally in that case.
      if (!itemEmbeddings.model.isReady()) {
        return;
      }
    }
    await enqueueRefreshEmbeddings(requireJobs(), { vaultId, inputs });
  }

  async function enqueueItemDerivedRefreshJob(
    vaultId: string,
    vaultPath: string,
    itemId: string,
    contentRevision: number,
    fileMtimeMs: number,
    itemUrl?: string | null,
    previousTagIds?: string[],
  ): Promise<void> {
    await enqueueItemDerivedRefreshWithFailureReporting(
      { requireJobs, jobPermanentFailure },
      {
        vaultId,
        vaultPath,
        itemId,
        contentRevision,
        fileMtimeMs,
        ...(itemUrl !== undefined ? { itemUrl } : {}),
        ...(previousTagIds !== undefined ? { previousTagIds } : {}),
      },
    );
  }

  async function enqueueTagCatalogPruneJob(
    vaultId: string,
    vaultPath: string,
    candidateTagIds?: readonly string[],
  ): Promise<void> {
    await enqueueJobWithFailureReporting(
      { requireJobs, jobPermanentFailure },
      "tagCatalogPrune",
      (queue) =>
        enqueueTagCatalogPrune(queue, {
          vaultId,
          vaultPath,
          ...(candidateTagIds !== undefined ? { candidateTagIds: [...candidateTagIds] } : {}),
        }),
    );
  }

  function getContext() {
    return {
      fs,
      index: getIndex(),
      embeddings: itemEmbeddings,
      embeddingRefreshJobs: {
        enqueue: enqueueEmbeddingRefresh,
      },
      itemDerivedRefreshJobs: {
        enqueue: enqueueItemDerivedRefreshJob,
      },
      tagCatalogPruneJobs: {
        enqueue: enqueueTagCatalogPruneJob,
      },
    };
  }

  // Periodic catch-up for missing/stale item embeddings (#742).
  // Defaults: interval 3 min / catch-up 5s, batchSize 50, scanLimit 200.
  // Created after derivedCatchUpRefresher below — see assignment near refresher.
  let embeddingReconcile!: ReturnType<typeof createEmbeddingReconcileScheduler>;

  async function ensureInitialized(): Promise<void> {
    await indexBoot.ensureHealthy();
  }

  // Serialize folder path mutators with watcher reindexVaultBatch so
  // rewriteItemIds cannot race reconcileIndexFolderPrefixFromFilesystem.
  // Full vaultIndexSync stays off this queue — a long sync must not pin rename UI.
  const runExclusiveVaultMutation = createAsyncQueue().enqueue;

  const vaultSyncController = createVaultSyncController({
    getContext,
    vaultIndexSyncStatus,
    vaultFsWatcher,
    vaultLayoutGuard,
    requireJobs,
    jobPermanentFailure,
    isRuntimeClosed: () => runtimeClosed,
  });
  forceVaultIndexResync = vaultSyncController.forceVaultIndexResync;
  resetOnUnhealthyRebuild = vaultSyncController.resetOnUnhealthyRebuild;

  phaseBHandlerBindings.vaultIndexSync = createVaultIndexSyncHandler({
    startVaultIndexSync: vaultSyncController.startVaultIndexSync,
    enqueueTagCatalogReconcile: async (vaultId, vaultPath) => {
      await enqueueJobWithFailureReporting(
        { requireJobs, jobPermanentFailure },
        "tagCatalogPrune",
        (queue) =>
          enqueueTagCatalogPrune(queue, { vaultId, vaultPath }),
      );
    },
  });
  phaseBHandlerBindings.reindexVaultBatch = createReindexVaultBatchHandler({
    getContext,
    onItemsSynced: vaultSyncController.notifyWatchItemsSynced,
    onWatchApplied: (vaultId, vaultPath) => {
      vaultLayoutGuard.schedule(vaultId, vaultPath);
    },
    runExclusiveVaultMutation,
  });

  const domainServices = createDomainServices({
    dataDir,
    ensureInitialized,
    getContext,
    getIndex,
    itemEmbeddings,
    appSettings,
    dashboardSnapshot,
    vaultFsWatcher,
    vaultSync: vaultSyncController,
    runExclusiveVaultMutation,
    vaultPresentationChanged,
    requireJobs,
    jobPermanentFailure,
  });
  vaultsHolder.current = domainServices.vaults;

  const localizeRemoteDisplayAssets = createLocalizeItemRemoteDisplayAssets({
    getContext,
    resolveActiveVault: () => vaults.resolveActiveVault(),
  });

  phaseBHandlerBindings.itemDerivedRefresh = createItemDerivedRefreshHandler({
    getContext,
    localizeRemoteDisplayAssets,
    onVaultPresentationChanged: (payload) =>
      vaultPresentationChanged.notify(payload),
  });

  phaseBHandlerBindings.tagCatalogPrune = createTagCatalogPruneHandler({
    getContext,
  });

  const { vaults, itemsSearch, tagsFolders, mediaCover } = domainServices;

  async function requireActiveVaultPath(vaultId: string): Promise<string> {
    const active = await vaults.resolveActiveVault();
    if (active.vault.id !== vaultId) {
      throw new Error(`active vault mismatch for job: ${vaultId}`);
    }
    return active.path;
  }

  phaseBHandlerBindings.generateCover = createGenerateCoverHandler({
    getContext,
    resolveVaultPath: requireActiveVaultPath,
    generateCoverFromMedia,
    generateCoverFromMediaPath,
    invalidateThumbnailPathCache: (itemId) =>
      mediaCover.invalidateThumbnailPathCache(itemId),
    onVaultPresentationChanged: (payload) =>
      vaultPresentationChanged.notify(payload),
    getLocale,
  });

  phaseBHandlerBindings.refreshEmbeddings = createRefreshEmbeddingsHandler({
    refresh: (inputs) => itemEmbeddings.refresh(inputs),
  });

  phaseBHandlerBindings.dropImportBatch = createDropImportBatchHandler({
    createItem: (input) => itemsSearch.createItem(input),
    attachMediaFiles: (itemId, files) =>
      mediaCover.attachMediaFiles(itemId, files),
    updateItemSource: (itemId, raw) =>
      itemsSearch.updateItemSource(itemId, raw),
  });

  phaseBHandlerBindings.importFolder = createImportFolderHandler({
    createItem: (input) => itemsSearch.createItem(input),
    attachMediaFiles: (itemId, files) =>
      mediaCover.attachMediaFiles(itemId, files),
    updateItemSource: (itemId, raw) =>
      itemsSearch.updateItemSource(itemId, raw),
    findItemIdByUrl: (vaultId, url) => getIndex().findItemIdByUrl(vaultId, url),
    assertActiveVault: async (vaultId) => {
      await requireActiveVaultPath(vaultId);
    },
  });

  configureExportItemPdfStore(dataDir);
  const buildItemPrintHtml = createBuildItemPrintHtml({
    getContext,
    resolveActiveVault: () => vaults.resolveActiveVault(),
    getItem: (itemId) => itemsSearch.getItemById(itemId),
    videoStillBytes: async (absolutePath, filename) => {
      const cover = await generateCoverFromMediaPath(
        absolutePath,
        filename,
        "video",
      );
      return cover?.data ?? null;
    },
    getLocale,
  });

  phaseBHandlerBindings.exportItemPdf = createExportItemPdfHandler({
    buildItemPrintHtml,
    htmlToPdf: createPlaywrightHtmlToPdf(),
    assertPdfEngineReady: assertPlaywrightChromiumReady,
    assertActiveVault: async (vaultId) => {
      await requireActiveVaultPath(vaultId);
    },
  });

  const dropImport = createDropImportRuntime({
    dataDir,
    resolveActiveVault: () => vaults.resolveActiveVault(),
    requireJobs,
  });

  const exportItemPdf = createExportItemPdfRuntime({
    resolveActiveVault: () => vaults.resolveActiveVault(),
    requireJobs,
  });

  const waitDerived = createWaitDerivedRuntime({
    resolveActiveVault: () => vaults.resolveActiveVault(),
    requireJobs,
  });

  const credentials = createCredentialsService({
    backend: createOsKeychainBackend(),
  });

  const resolveActiveVaultId = async () => {
    const { vault } = await vaults.resolveActiveVault();
    return vault.id;
  };

  const {
    syncPlugins,
    telegramSync,
    syncPluginWake: syncPluginWakeInner,
  } = createSyncPluginRuntime({
    fs,
    dataDir,
    credentials,
    itemsSearch,
    mediaCover,
    tagsFolders,
    resolveActiveVaultId,
    requireJobs,
    jobPermanentFailure,
    wakePolicies: options.wakePolicies,
    getLocale,
  });

  const instagramExtractor = createInstagramExtractorPlugin({
    getItemById: (itemId) => itemsSearch.getItemById(itemId),
    updateItem: (itemId, input) => itemsSearch.updateItem(itemId, input),
    attachMediaFiles: (itemId, files) =>
      mediaCover.attachMediaFiles(itemId, files),
  });

  const pinterestExtractor = createPinterestExtractorPlugin({
    getItemById: (itemId) => itemsSearch.getItemById(itemId),
    updateItem: (itemId, input) => itemsSearch.updateItem(itemId, input),
    attachMediaFiles: (itemId, files) =>
      mediaCover.attachMediaFiles(itemId, files),
  });

  const youtubeExtractor = createYoutubeExtractorPlugin({
    getItemById: (itemId) => itemsSearch.getItemById(itemId),
    updateItem: (itemId, input) => itemsSearch.updateItem(itemId, input),
    attachMediaFromPath: (itemId, file) =>
      mediaCover.attachMediaFromPath(itemId, file),
  });

  const twitterExtractor = createTwitterExtractorPlugin({
    getItemById: (itemId) => itemsSearch.getItemById(itemId),
    updateItem: (itemId, input) => itemsSearch.updateItem(itemId, input),
    attachMediaFiles: (itemId, files) =>
      mediaCover.attachMediaFiles(itemId, files),
  });

  const redditExtractor = createRedditExtractorPlugin({
    getItemById: (itemId) => itemsSearch.getItemById(itemId),
    updateItem: (itemId, input) => itemsSearch.updateItem(itemId, input),
    attachMediaFiles: (itemId, files) =>
      mediaCover.attachMediaFiles(itemId, files),
  });

  const extract = createExtractPluginRegistry({
    getItemById: (itemId) => itemsSearch.getItemById(itemId),
    createCatalog: () => [
      instagramExtractor,
      pinterestExtractor,
      youtubeExtractor,
      twitterExtractor,
      redditExtractor,
    ],
  });

  phaseBHandlerBindings.itemExtractAuto = createItemExtractAutoHandler({
    discoverExtractCandidates: (itemId) =>
      extract.discoverExtractCandidates(itemId),
    extractItemCandidate: (itemId, candidate) =>
      extract.extractItemCandidate(itemId, candidate),
    extractAutoAttempts: createExtractAutoAttemptStore({ fs, dataDir }),
    jobPermanentFailure,
    getLocale,
  });

  // Boot order: open()/start() may run before ensureActiveVault. Wake again on
  // vault-ready (same signal as sync plugins) so reconcile does not wait a full interval.
  // Enqueue local vaultIndexSync *before* network syncPluginPull so a Telegram
  // timeout cannot hold the sole vault-mutating bulk slot ahead of disk sync.
  const syncPluginWake: typeof syncPluginWakeInner = {
    register: (pluginId, policy) =>
      syncPluginWakeInner.register(pluginId, policy),
    dispose: () => syncPluginWakeInner.dispose(),
    async notifyVaultReady() {
      const active = vaultsHolder.current?.getActiveVaultEntry();
      if (active) {
        // Same as kickoffVaultIndexSync: layout guard before sync enqueue (#277).
        vaultLayoutGuard.schedule(active.meta.id, active.path);
        try {
          await enqueueVaultIndexSync(requireJobs(), {
            vaultId: active.meta.id,
            vaultPath: active.path,
            reason: "kickoff",
          });
        } catch (error) {
          reportEnqueueFailure(jobPermanentFailure, "vaultIndexSync", error);
        }
      }
      await syncPluginWakeInner.notifyVaultReady();
      embeddingReconcile.wake();
    },
  };

  const derivedCatchUpRefresher = createDerivedCatchUpStatusRefresher({
    store: derivedCatchUpStatus,
    // Fail closed when the queue is already torn down (#817 / #811).
    stats: async () => {
      if (!jobsQueue) {
        return { ...emptyStatusCounts(), byType: {} };
      }
      return jobsQueue.stats();
    },
    getActiveVaultId: () =>
      vaultsHolder.current?.getActiveVaultEntry()?.meta.id ?? null,
    isEmbeddingReconcileActive: () => embeddingReconcile.isCatchUpActive(),
    loadEmbeddingCoverage: async (vaultId) =>
      countVaultEmbeddingCoverage(
        requireSqlSession(),
        vaultId,
        itemEmbeddings.engine.modelId,
      ),
  });
  embeddingReconcile = createEmbeddingReconcileScheduler({
    isHealthy: () => indexBoot.isHealthy() && !runtimeClosed,
    isModelReady: () => itemEmbeddings.model.isReady(),
    resolveActiveVaultId: () =>
      vaultsHolder.current?.getActiveVaultEntry()?.meta.id ?? null,
    getDb: requireSqlSession,
    getModelId: () => itemEmbeddings.engine.modelId,
    enqueueRefresh: enqueueEmbeddingRefresh,
    onActivity: () => {
      void derivedCatchUpRefresher.refresh();
    },
  });
  itemEmbeddings.model.onReady(() => embeddingReconcile.wake());

  return {
    dataDir,
    async open() {
      await indexBoot.open();
      if (!jobsQueue) {
        // Resolves after the on-disk check; downloading continues in background.
        await itemEmbeddings.model.start();
        jobsQueue = await createJobQueue({
          dbPath: jobsDbPath,
          ...(itemEmbeddings.model.isReady()
            ? {}
            : {
                cancelActiveOnOpen: {
                  type: refreshEmbeddingsJobType.id,
                  onCancel: async (leftover) => {
                    await ensureInitialized();
                    for (const job of leftover) {
                      const payload = refreshEmbeddingsJobPayloadSchema.parse(
                        JSON.parse(job.payload_json),
                      );
                      await itemEmbeddings.deferRefresh(payload.inputs);
                    }
                  },
                },
              }),
          registry: createHostJobRegistry(),
          onPermanentFailure: (info) => {
            jobPermanentFailure.notify(info);
          },
          onActivity: () => {
            void derivedCatchUpRefresher.refresh();
          },
        });
        jobsQueue.start();
        await derivedCatchUpRefresher.refresh(true);
      }
      embeddingReconcile.start();
    },
    ensureInitialized,
    isHealthy: () => indexBoot.isHealthy(),
    async close() {
      runtimeClosed = true;
      derivedCatchUpRefresher.dispose();
      embeddingReconcile.dispose();
      await itemEmbeddings.model.stop();
      vaultLayoutGuard.dispose();
      syncPluginWake.dispose();
      await Promise.allSettled([...vaultSyncController.vaultSyncPromises.values()]);
      await vaultFsWatcher.stop();
      if (jobsQueue) {
        await jobsQueue.stop();
        jobsQueue = null;
      }
      const sql = indexBoot.getSql();
      if (sql) {
        await sql.close();
      }
    },
    vaultIndexSyncStatus,
    derivedCatchUpStatus,
    vaultPresentationChanged,
    startVaultFilesystemWatcher: (vaultId, vaultPath) =>
      vaultFsWatcher.start(vaultId, vaultPath),
    stopVaultFilesystemWatcher: () => vaultFsWatcher.stop(),
    isVaultFilesystemWatcherActive: () => vaultFsWatcher.isWatching(),
    itemsSearch,
    tagsFolders,
    mediaCover,
    dropImport,
    exportItemPdf,
    waitDerived,
    vaults,
    appSettings,
    credentials,
    syncPlugins,
    extract,
    telegramSync,
    syncPluginWake,
    dashboardSnapshot,
    jobs,
    jobPermanentFailure,
  };
}
