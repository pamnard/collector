export const INDEX_TABLES = [
  "schema_migrations",
  "vaults",
  "items",
  "tags",
  "item_tags",
  "collections",
  "item_collections",
  "media",
  "source_refs",
  "items_fts",
  "item_embeddings",
  "folder_centroids",
  "item_edges",
  "index_build",
] as const;

/** Required sqlite indexes for hot paths (validated at startup). */
export const REQUIRED_INDEX_NAMES = [
  "idx_items_vault_created",
  "idx_items_content_type",
  "idx_items_sort_order",
  "idx_items_folder_path",
  "idx_items_vault_id",
  "idx_item_tags_tag_id",
  "idx_item_embeddings_model",
  "idx_folder_centroids_model",
  "idx_item_edges_to_text",
  "idx_item_edges_from_text",
  "idx_item_edges_text_dedup",
  "idx_item_edges_user_pair",
  "idx_item_edges_text_raw_target",
] as const;

export const ITEM_EMBEDDINGS_COLUMNS = [
  "item_id",
  "model_id",
  "content_revision",
  "input_fingerprint",
  "dims",
  "vector",
  "updated_at",
] as const;

export const FOLDER_CENTROIDS_COLUMNS = [
  "folder_path",
  "model_id",
  "dims",
  "item_count",
  "sum_vector",
  "updated_at",
] as const;

export const ITEM_EDGES_COLUMNS = [
  "id",
  "vault_id",
  "from_id",
  "to_id",
  "raw_target",
  "source",
  "kind",
  "position",
  "resolve_status",
  "created_at",
  "updated_at",
] as const;

export const ITEMS_COLUMNS = [
  "id",
  "vault_id",
  "title",
  "description",
  "url",
  "content_type",
  "source_type",
  "source_id",
  "metadata_json",
  "properties_json",
  "thumbnail_path",
  "has_content_file",
  "sort_order",
  "folder_path",
  "created_at",
  "updated_at",
  "file_mtime_ms",
  "content_revision",
  "word_count",
  "character_count",
] as const;
