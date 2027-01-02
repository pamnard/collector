import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { useI18n } from "../../i18n";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { PAGE_SIZE_OPTIONS } from "./wanted-links-shared";

export function WantedLinksPaginationBar({
  total,
  pageIndex,
  pageSize,
  loading,
  onPageSize,
  onPageIndex,
}: {
  total: number;
  pageIndex: number;
  pageSize: number;
  loading: boolean;
  onPageSize: (size: (typeof PAGE_SIZE_OPTIONS)[number]) => void;
  onPageIndex: (updater: number | ((i: number) => number)) => void;
}) {
  const { t } = useI18n();
  if (total <= 0) {
    return null;
  }
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const canPrev = pageIndex > 0;
  const canNext = (pageIndex + 1) * pageSize < total;
  return (
    <div className="flex items-center justify-between px-2">
      <div className="flex-1 text-sm text-neutral-500 dark:text-neutral-400">
        {pageIndex * pageSize + 1}–
        {t("links.pageRangeOf", {
          upto: Math.min((pageIndex + 1) * pageSize, total),
          total,
        })}
      </div>
      <div className="flex items-center space-x-6 lg:space-x-8">
        <div className="flex items-center space-x-2">
          <p className="text-sm font-medium">{t("links.perPage")}</p>
          <Select
            value={String(pageSize)}
            onValueChange={(value) => {
              onPageSize(Number(value) as (typeof PAGE_SIZE_OPTIONS)[number]);
              onPageIndex(0);
            }}
          >
            <SelectTrigger className="h-8 w-[70px]">
              <SelectValue placeholder={String(pageSize)} />
            </SelectTrigger>
            <SelectContent side="top">
              {PAGE_SIZE_OPTIONS.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex w-[100px] items-center justify-center text-sm font-medium">
          {t("links.pageOf", { page: pageIndex + 1, total: pageCount })}
        </div>
        <div className="flex items-center space-x-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="hidden size-8 lg:flex"
            onClick={() => onPageIndex(0)}
            disabled={!canPrev || loading}
            aria-label={t("links.firstPageAria")}
          >
            <ChevronsLeft />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-8"
            onClick={() => onPageIndex((i) => Math.max(0, i - 1))}
            disabled={!canPrev || loading}
            aria-label={t("links.prevPageAria")}
          >
            <ChevronLeft />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-8"
            onClick={() => onPageIndex((i) => i + 1)}
            disabled={!canNext || loading}
            aria-label={t("links.nextPageAria")}
          >
            <ChevronRight />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="hidden size-8 lg:flex"
            onClick={() => onPageIndex(pageCount - 1)}
            disabled={!canNext || loading}
            aria-label={t("links.lastPageAria")}
          >
            <ChevronsRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
