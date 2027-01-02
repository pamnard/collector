import { Search, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../../i18n";
import { useShell } from "./AppLayout";
import { Input } from "../ui/input";
import { useSidebarSearchResults } from "./use-sidebar-search-results";

interface SidebarSearchPanelProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  vaultRevision: number;
  searchIndexBuilding?: boolean;
}

export function SidebarSearchPanel({
  searchQuery,
  onSearchChange,
  vaultRevision,
  searchIndexBuilding = false,
}: SidebarSearchPanelProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { itemPruneSignal, sidebarSearchLiveSeq } = useShell();
  const {
    debouncedQuery,
    results,
    isLoading,
    isLoadingMore,
    error,
    hasMore,
    loadMore,
  } = useSidebarSearchResults({
    searchQuery,
    vaultRevision,
    itemPruneSignal,
    sidebarSearchLiveSeq,
  });

  const placeholder = searchIndexBuilding
    ? t("sidebar.search.placeholderTitleOnly")
    : t("sidebar.search.placeholder");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 py-2">
        <div className="relative flex w-full items-center">
          <Search
            size={16}
            className="pointer-events-none absolute left-3 text-neutral-500"
          />
          <Input
            type="text"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                onSearchChange("");
              }
            }}
            placeholder={placeholder}
            title={
              searchIndexBuilding
                ? t("sidebar.search.titleOnlyHint")
                : undefined
            }
            className="h-9 border-black/10 dark:border-white/10 bg-neutral-100/80 dark:bg-neutral-700/80 pl-9 pr-9 text-sm"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="absolute right-2 rounded-lg p-1 text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100"
              title={t("sidebar.search.clearTitle")}
              aria-label={t("sidebar.search.clearAria")}
            >
              <X size={16} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
        {!debouncedQuery.trim() ? (
          <p className="px-4 py-3 text-sm text-neutral-500">
            {t("sidebar.search.enterQuery")}
          </p>
        ) : null}
        {isLoading ? (
          <p className="px-4 py-3 text-sm text-neutral-500">
            {t("sidebar.search.searching")}
          </p>
        ) : null}
        {error ? (
          <p className="px-4 py-3 text-sm text-red-400 whitespace-pre-wrap">
            {error}
          </p>
        ) : null}
        {!isLoading && !error && debouncedQuery.trim() && results.length === 0 ? (
          <p className="px-4 py-3 text-sm text-neutral-500">
            {t("sidebar.search.empty")}
          </p>
        ) : null}
        <ul className="divide-y divide-black/10 dark:divide-white/10">
          {results.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => navigate(`/item/${item.id}`)}
                className="flex w-full flex-col items-start gap-1 px-4 py-3 text-left text-sm transition-colors hover:bg-neutral-100/65 dark:hover:bg-neutral-700/65"
              >
                <span className="line-clamp-2 font-medium text-neutral-900 dark:text-neutral-100">
                  {item.title}
                </span>
                {item.description ? (
                  <span className="line-clamp-2 text-neutral-500 dark:text-neutral-400">
                    {item.description}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
        {!isLoading && hasMore ? (
          <div className="px-4 py-3">
            <button
              type="button"
              onClick={loadMore}
              disabled={isLoadingMore}
              className="w-full rounded-lg px-3 py-2 text-sm text-neutral-700 dark:text-neutral-200 transition-colors hover:bg-neutral-100/65 dark:hover:bg-neutral-700/65 disabled:opacity-60"
            >
              {isLoadingMore ? t("common.loading") : t("sidebar.search.loadMore")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
