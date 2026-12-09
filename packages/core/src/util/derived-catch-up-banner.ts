import type {
  DerivedCatchUpStatus,
  EmbeddingCatchUpStatus,
} from "@collector/api";

/** Label for the derived index catch-up alert (#767). */
export function formatDerivedCatchUpBannerLabel(
  status: DerivedCatchUpStatus,
): string {
  const total = status.pending + status.running;
  if (total <= 1) {
    return "Обновление индекса…";
  }
  return `Обновление индекса… ${total}`;
}

/** Label for related-items / embedding catch-up alert. */
export function formatEmbeddingCatchUpBannerLabel(
  status: Pick<EmbeddingCatchUpStatus, "ready" | "total">,
): string {
  if (status.total <= 0) {
    return "Индексация рекомендаций…";
  }
  return `Индексация рекомендаций… ${status.ready}/${status.total}`;
}
