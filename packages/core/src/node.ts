/**
 * Node-only filesystem adapter + host embedding runtime + markdownlint.
 * Do not import from the Vite UI bundle — use `@collector/core` there.
 */

export { NodeFileSystemAdapter } from "./adapters/node-fs.js";
export {
  EMBEDDING_DIMS,
  EMBEDDING_MODEL_ID,
  FakeEmbeddingEngine,
  deleteItemEmbedding,
  findSimilarItemIds,
  markDeferredItemEmbeddingsStale,
  getItemEmbedding,
  listItemEmbeddingsForModel,
  putItemEmbedding,
  recomputeItemEmbedding,
  recomputeItemEmbeddingsBatch,
  suggestItemFolderMoves,
} from "./embeddings/node.js";
export type {
  EmbeddingEngine,
  FolderMoveSuggestion,
  ItemEmbeddingRow,
  ItemEmbeddingSource,
  SimilarItemHit,
  SuggestItemFolderMovesOptions,
} from "./embeddings/node.js";
export {
  DEFAULT_ON_DEMAND_FOLDER_NEIGHBOR_LIMIT,
  countVaultEmbeddingCoverage,
  planOnDemandFolderEmbeddingInputs,
} from "./embeddings/index.js";
export type {
  OnDemandFolderEmbeddingOptions,
  VaultEmbeddingCoverage,
} from "./embeddings/index.js";

export { normalizeMarkdown } from "./markdown/normalize-markdown.js";
export type { NormalizeMarkdownResult } from "./markdown/normalize-markdown.js";
