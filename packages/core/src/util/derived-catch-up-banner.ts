import type {
  DerivedCatchUpStatus,
  EmbeddingCatchUpStatus,
} from "@collector/api";
import { translate, type AppLocale } from "@collector/shared";

/** Label for the derived index catch-up alert (#767). */
export function formatDerivedCatchUpBannerLabel(
  status: DerivedCatchUpStatus,
  locale: AppLocale = "en",
): string {
  const total = status.pending + status.running;
  if (total <= 1) {
    return translate(locale, "service.derivedUpdatingSingle");
  }
  return translate(locale, "service.derivedUpdatingCount", { total });
}

/** Label for related-items / embedding catch-up alert. */
export function formatEmbeddingCatchUpBannerLabel(
  status: Pick<EmbeddingCatchUpStatus, "ready" | "total">,
  locale: AppLocale = "en",
): string {
  if (status.total <= 0) {
    return translate(locale, "service.embeddingUpdating");
  }
  return translate(locale, "service.embeddingUpdatingProgress", {
    ready: status.ready,
    total: status.total,
  });
}
