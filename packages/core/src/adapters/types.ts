import type { ItemFile, MediaFileMeta, SourceRef, Tag, VaultMeta } from "@collector/shared";
import type {
  BrokenOutgoingSourceSort,
  BrokenOutgoingSourcesResult,
  WantedLinkResolveStatus,
  WantedLinkSourcesResult,
  WantedLinkTargetSort,
  WantedLinkTargetsResult,
} from "../edges/types.js";
import type { NavSearchFilter } from "../search/nav-filter.js";

export interface VaultItemStatMeta {
  /** Vault-relative posix path of the markdown item (e.g. `Inbox/note.md`). */
  id: string;
  mtimeMs: number | null;
}

export interface VaultItemMetaRead {
  /** Vault-relative posix path of the markdown item (e.g. `Inbox/note.md`). */
  id: string;
  documentMarkdown: string;
  mtimeMs?: number | null;
}

export interface VaultItemSourceRefRead {
  /** Vault-relative posix path of the markdown item (e.g. `Inbox/note.md`). */
  id: string;
  /** Raw JSON text, or null if sidecar missing. */
  sourceJson: string | null;
}

/** Directory listing entry with file-vs-directory bit (#278). */
export interface VaultDirEntry {
  name: string;
  isDirectory: boolean;
}

export interface FileSystemAdapter {
  exists(path: string): Promise<boolean>;
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  /**
   * Create a new text file exclusively (fail if path already exists).
   * Node: `flag: 'wx'`. Tauri: Rust `create_new`. Used for cross-process locks.
   */
  writeTextExclusive(path: string, content: string): Promise<void>;
  readBinary(path: string): Promise<Uint8Array>;
  writeBinary(path: string, content: Uint8Array): Promise<void>;
  /**
   * Copy a file on disk without buffering the whole payload in heap.
   * Used for large media attaches (e.g. YouTube extract).
   */
  copyFile(from: string, to: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  readDir(path: string): Promise<string[]>;
  /** Like `readDir`, but includes whether each entry is a directory. */
  readDirEntries(path: string): Promise<VaultDirEntry[]>;
  stat(path: string): Promise<{ mtimeMs: number | null; sizeBytes: number | null }>;
  /**
   * Bump path atime/mtime to now, or to `mtimeMs` when provided.
   * Explicit mtime is required so rapid item rewrites can advance past a
   * stuck FS timestamp (presentation stamps / derived-job keys).
   */
  touch(path: string, mtimeMs?: number): Promise<void>;
  remove(path: string, options?: { recursive?: boolean }): Promise<void>;
  /** Move/rename a file or directory (used for folder renames + item moves). */
  rename(from: string, to: string): Promise<void>;
  join(...parts: string[]): string;
  /** One host round-trip: recursively stat every markdown item `.md` file under vault root. */
  statVaultItemsMeta?(vaultPath: string): Promise<VaultItemStatMeta[]>;
  /** One host round-trip per chunk: read markdown documents for the given vault-relative paths. */
  readVaultItemsMeta?(
    vaultPath: string,
    itemIds: string[],
  ): Promise<VaultItemMetaRead[]>;
  /** One host round-trip per chunk: read source reference sidecars for the given item paths. */
  readVaultItemSourceRefs?(
    vaultPath: string,
    itemIds: string[],
  ): Promise<VaultItemSourceRefRead[]>;
}

export interface ItemSyncMeta {
  id: string;
  file_mtime_ms: number | null;
  updated_at: string;
  content_revision: number;
  created_at: string;
}

export interface ItemSyncMetaPatch {
  fileMtimeMs: number;
  updatedAt: string;
  contentRevision: number;
  createdAt: string;
}

export interface ReconcileFingerprint {
  itemsDirMtimeMs: number;
  itemCount: number;
}

export interface IndexedItem {
  item: ItemFile;
  /** Full on-disk markdown (frontmatter + body) for FTS (#534). */
  content: string | null;
  /** Non-empty markdown body present — not derived from FTS content string. */
  hasContentFile: boolean;
  sourceRef: SourceRef | null;
  fileMtimeMs?: number | null;
}

/** List/filter fields only — no content read, FTS without body (#71 Phase A). */
export interface IndexedItemMetadata {
  item: ItemFile;
  fileMtimeMs?: number | null;
}

/** Content + source_ref + FTS document after metadata is already in the index (#71 Phase B). */
export interface ItemContentUpsert {
  itemId: string;
  title: string;
  description: string;
  /** Full on-disk markdown (frontmatter + body) for FTS (#534). */
  content: string | null;
  /** Non-empty markdown body present — not derived from FTS content string. */
  hasContentFile: boolean;
  sourceRef: SourceRef | null;
}

export interface ItemIdRewriteMapping {
  oldId: string;
  newId: string;
  folderPath: string;
}

/** Anchor for exact-folder chronological neighbors (#344). */
export interface AdjacentItemAnchor {
  id: string;
  folder_path: string;
  created_at: string;
}

export interface AdjacentItemRef {
  id: string;
  title: string;
}

export interface AdjacentItemsResult {
  prev: AdjacentItemRef | null;
  next: AdjacentItemRef | null;
}

export interface VaultIndexAdapter {
  upsertVault(meta: VaultMeta, vaultPath: string): Promise<void>;
  deleteVault(vaultId: string): Promise<void>;
  upsertItem(record: IndexedItem, vaultId: string): Promise<void>;
  upsertItemMetadata(record: IndexedItemMetadata, vaultId: string): Promise<void>;
  upsertItemMetadataBatch(
    records: IndexedItemMetadata[],
    vaultId: string,
  ): Promise<void>;
  upsertItemContent(input: ItemContentUpsert): Promise<void>;
  upsertItemContentBatch(inputs: ItemContentUpsert[]): Promise<void>;
  deleteItem(itemId: string): Promise<void>;
  /** Batch index row removal (media/source_refs/FTS/embeddings/items). */
  deleteItemsBatch(itemIds: string[]): Promise<void>;
  /** Copy index rows oldId → newId after a directory rename (no vault FS reads). */
  rewriteItemIds(mappings: ItemIdRewriteMapping[]): Promise<void>;
  upsertMedia(media: MediaFileMeta): Promise<void>;
  deleteMedia(mediaId: string): Promise<void>;
  deleteMediaForItem(itemId: string): Promise<void>;
  upsertTag(tag: Tag, vaultId: string): Promise<void>;
  deleteTag(tagId: string): Promise<void>;
  listTagsWithCounts(vaultId: string): Promise<
    Array<Tag & { item_count: number }>
  >;
  /** Tag ids linked to at least one indexed item (#935). */
  listReferencedTagIds(vaultId: string): Promise<string[]>;
  /** Index tag rows with zero item_tags refs (#935). */
  listOrphanTagIds(vaultId: string): Promise<string[]>;
  listItemIdsByTag(
    vaultId: string,
    tagId: string,
    options?: ItemIdListOptions,
  ): Promise<string[]>;
  listItemIdsByFolderPrefix(
    vaultId: string,
    folderPath: string,
    options?: ItemIdListOptions,
  ): Promise<string[]>;
  /**
   * Chronological neighbors in the exact same folder (#344).
   * `prev` = older, `next` = newer; tie-break by `id`.
   */
  getAdjacentItems(
    vaultId: string,
    anchor: AdjacentItemAnchor,
  ): Promise<AdjacentItemsResult>;
  listItemIdsByNavFilter(
    vaultId: string,
    filter: NavSearchFilter,
    options?: ItemIdPageOptions,
  ): Promise<string[]>;
  countItemIdsByNavFilter(
    vaultId: string,
    filter: NavSearchFilter,
  ): Promise<number>;
  listFolderItemCounts(
    vaultId: string,
  ): Promise<Array<{ folder_path: string; item_count: number }>>;
  listVaultItemIds(vaultId: string): Promise<string[]>;
  listItemFilesByIds(vaultId: string, itemIds: string[]): Promise<ItemFile[]>;
  /** Parallel presentation stamps (file_mtime_ms) for dashboard freshness (#623). */
  listItemPresentationStampsByIds(
    vaultId: string,
    itemIds: string[],
  ): Promise<string[]>;
  listVaultItemSyncMeta(vaultId: string): Promise<ItemSyncMeta[]>;
  listItemSyncMetaByIds(
    vaultId: string,
    itemIds: string[],
  ): Promise<ItemSyncMeta[]>;
  patchItemSyncMeta(itemId: string, meta: ItemSyncMetaPatch): Promise<void>;
  patchItemSyncMetaBatch(
    patches: Array<{ itemId: string } & ItemSyncMetaPatch>,
  ): Promise<void>;
  getReconcileFingerprint(vaultId: string): Promise<ReconcileFingerprint | null>;
  setReconcileFingerprint(
    vaultId: string,
    fingerprint: ReconcileFingerprint,
  ): Promise<void>;
  searchItemIds(
    vaultId: string,
    ftsQuery: string,
    filter: NavSearchFilter,
    options?: ItemIdPageOptions,
  ): Promise<string[]>;
  countSearchItemIds(
    vaultId: string,
    ftsQuery: string,
    filter: NavSearchFilter,
  ): Promise<number>;
  /** Rebuild persisted text edges for one vault after sync (#407). */
  rebuildVaultTextEdges(vaultId: string): Promise<void>;
  /** User↔user edges stored in item_edges (#407). */
  addUserEdge(vaultId: string, itemA: string, itemB: string): Promise<void>;
  removeUserEdge(vaultId: string, itemA: string, itemB: string): Promise<void>;
  listUserEdges(
    vaultId: string,
    itemId: string,
  ): Promise<Array<{ id: string; title: string }>>;
  /** Index-only backlink query for parity/tests (#407). */
  listTextBacklinkSources(
    targetItemId: string,
  ): Promise<Array<{ id: string; title: string }>>;
  /** UI backlinks from item_edges (resolved + title/path raw matches). */
  listItemBacklinkSourcesFromEdges(
    targetItemId: string,
  ): Promise<Array<{ id: string; title: string }>>;
  /** Paginated wanted / missing text-link targets (#595). */
  queryWantedLinkTargets(
    vaultId: string,
    page: { limit: number; offset: number },
    sort?: WantedLinkTargetSort,
  ): Promise<WantedLinkTargetsResult>;
  /** Source notes for one wanted target (#595). */
  listWantedLinkTargetSources(
    vaultId: string,
    target: {
      rawTarget: string;
      resolveStatus: WantedLinkResolveStatus;
    },
    page?: { limit: number; offset: number },
  ): Promise<WantedLinkSourcesResult>;
  /** Notes with broken outgoing text-links (#596). */
  queryBrokenOutgoingLinkSources(
    vaultId: string,
    page: { limit: number; offset: number },
    sort?: BrokenOutgoingSourceSort,
  ): Promise<BrokenOutgoingSourcesResult>;
}

export interface ItemIdPageOptions {
  limit?: number;
  offset?: number;
  /** Server-side ORDER BY for listItemIds* (#339). Unknown keys rejected. */
  sort?: { key: string; dir: "asc" | "desc" };
}

export type ItemIdListOptions = ItemIdPageOptions;

/** Refresh disposable item embeddings after index writes (#413). */
export type ItemEmbeddingRefreshInput = {
  itemId: string;
  title: string;
  description: string;
  tagNames: string[];
  body?: string;
  contentRevision: number;
};

export type ItemEmbeddingsPort = {
  refresh(inputs: ItemEmbeddingRefreshInput[]): Promise<void>;
};

export interface VaultContext {
  fs: FileSystemAdapter;
  index: VaultIndexAdapter;
  /**
   * Semantic vector compute port used by the refreshEmbeddings job handler.
   * Must not be called from write/sync paths — use `embeddingRefreshJobs` (#633 / #639).
   */
  embeddings?: ItemEmbeddingsPort;
  /**
   * When set, embedding refresh is enqueued as a durable job (#633).
   * Required whenever semantic refresh is enabled; inline `embeddings.refresh`
   * on write/sync is forbidden (#639).
   */
  embeddingRefreshJobs?: {
    enqueue(
      vaultId: string,
      inputs: ItemEmbeddingRefreshInput[],
    ): Promise<void>;
  };
  /**
   * When set, per-item SQL/FTS upsert is enqueued as a durable job (#766).
   * Inline `index.upsertItem` on write paths is skipped after enqueue succeeds.
   */
  itemDerivedRefreshJobs?: {
    enqueue(
      vaultId: string,
      vaultPath: string,
      itemId: string,
      contentRevision: number,
      fileMtimeMs: number,
      itemUrl?: string | null,
      previousTagIds?: string[],
    ): Promise<void>;
  };
  /**
   * When set, unused tag catalog prune is enqueued (#935).
   * Omit `candidateTagIds` for a full vault reconcile.
   */
  tagCatalogPruneJobs?: {
    enqueue(
      vaultId: string,
      vaultPath: string,
      candidateTagIds?: readonly string[],
    ): Promise<void>;
  };
}

export interface CreateVaultInput {
  name: string;
  description?: string;
  isDefault?: boolean;
}

export interface UpsertItemInput {
  item: ItemFile;
  content?: string | null;
  sourceRef?: SourceRef | null;
  /** Skip index enqueue/upsert; caller enqueues derived refresh once (#776). */
  deferIndexRefresh?: boolean;
}

export interface SyncReport {
  skipped: number;
  patched: number;
  /** Metadata rows written (list-visible). */
  indexed: number;
  /** Content/FTS body writes completed (Phase B). */
  contentIndexed: number;
  removed: number;
  errors: Array<{ itemId: string; message: string }>;
}

export type IndexSyncPhase = "metadata" | "content";

export interface IndexSyncProgress {
  phase: IndexSyncPhase;
  processed: number;
  total: number;
  skipped: number;
  patched: number;
  indexed: number;
  contentIndexed: number;
  removed: number;
}

export interface IndexSyncOptions {
  onProgress?: (progress: IndexSyncProgress) => void;
  onBatch?: (progress: IndexSyncProgress) => void;
  /**
   * Fired after Phase A (metadata) completes and before Phase B (content/FTS).
   * Also fired on reconcile fast-path / missing-vault no-op so callers can clear
   * "metadata not ready" UI without waiting for the whole sync promise.
   */
  onMetadataComplete?: (
    progress: IndexSyncProgress,
  ) => void | Promise<void>;
}

