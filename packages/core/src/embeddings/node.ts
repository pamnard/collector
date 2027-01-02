/** Node/host embedding runtime (SQLite store + engines). Not for Vite UI. */
export { FakeEmbeddingEngine } from "./fake-engine.js";
export {
  findSimilarItemIds,
  markDeferredItemEmbeddingsStale,
  recomputeItemEmbedding,
  recomputeItemEmbeddingsBatch,
  suggestItemFolderMoves,
} from "./item-embeddings.js";
export type {
  ItemEmbeddingSource,
  SuggestItemFolderMovesOptions,
} from "./item-embeddings.js";
export {
  deleteItemEmbedding,
  deleteItemEmbeddingsBatch,
  getItemEmbedding,
  listItemEmbeddingsForModel,
  putItemEmbedding,
  putItemEmbeddingsBatch,
  rewriteItemEmbeddingId,
} from "./embedding-store.js";
export {
  deleteFolderCentroid,
  getFolderCentroid,
  listFolderCentroidsForModel,
  rebuildAllFolderCentroids,
  rebuildFolderCentroid,
  rebuildFolderCentroids,
} from "./folder-centroid-store.js";
export type { FolderCentroidRow } from "./folder-centroid-store.js";
export type {
  EmbeddingEngine,
  FolderMoveSuggestion,
  ItemEmbeddingRow,
  SimilarItemHit,
} from "./types.js";
export {
  EMBEDDING_DIMS,
  EMBEDDING_MODEL_ID,
  EMBEDDING_MODEL_REVISION,
} from "./constants.js";
