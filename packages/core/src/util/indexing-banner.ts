import { translate, type AppLocale } from "@collector/shared";
import type { IndexSyncProgress } from "../adapters/types.js";

export type IndexBannerStatus = "idle" | "rebuilding" | "running" | "done";

export interface IndexBannerInput {
  status: IndexBannerStatus;
  progress: IndexSyncProgress | null;
}

/** Label for the indexing / rebuild status alert. */
export function formatIndexingBannerLabel(
  input: IndexBannerInput,
  locale: AppLocale = "en",
): string {
  if (input.status === "rebuilding") {
    return translate(locale, "service.indexingRebuilding");
  }

  const progress = input.progress;
  if (!progress || progress.total <= 0) {
    return translate(locale, "service.indexingVault");
  }
  if (progress.phase === "content") {
    return translate(locale, "service.indexingSearchProgress", {
      processed: progress.processed,
      total: progress.total,
    });
  }
  return translate(locale, "service.indexingProgress", {
    processed: progress.processed,
    total: progress.total,
  });
}
