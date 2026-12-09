import type {
  WantedLinkResolveStatus,
  WantedLinkSourceRow,
} from "@collector/api";

export const WANTED_LINKS_ERROR_ID = "wanted-links-error";
export const BROKEN_OUTGOING_ERROR_ID = "broken-outgoing-links-error";
export const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
export const SOURCES_PAGE_SIZE = 100;

export const TABLE_HEADER_CLASS =
  "bg-neutral-100/30 dark:bg-neutral-700/30 text-neutral-500 dark:text-neutral-400 [&_tr]:border-black/10 dark:[&_tr]:border-white/10";
export const TABLE_ROW_CLASS =
  "border-black/10 dark:border-white/10 hover:bg-neutral-100/20 dark:hover:bg-neutral-700/20";

export type LinksReportTab = "wanted" | "broken";

export type ExpandedKey = string;

export type SourcesEntry =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; rows: WantedLinkSourceRow[]; total: number }
  | { kind: "loading-more"; rows: WantedLinkSourceRow[]; total: number };

export function targetKey(
  rawTarget: string,
  resolveStatus: WantedLinkResolveStatus,
): ExpandedKey {
  return `${resolveStatus}\0${rawTarget}`;
}

export function parseLinksReportTab(raw: string | null): LinksReportTab {
  return raw === "broken" ? "broken" : "wanted";
}
