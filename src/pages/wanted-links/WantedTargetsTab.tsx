import { Fragment, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  Link2Off,
} from "lucide-react";
import type { WantedLinkTargetRow } from "@collector/api";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../../components/alerts/AlertBusProvider";
import { rememberTitles } from "../../lib/item-known-preview";
import { useI18n } from "../../i18n";
import { Button } from "../../components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { getCollectorService } from "../../services/collector-client";
import { errorMessage } from "../../services/runtime-error";
import { cn } from "../../lib/utils";
import { WantedLinksPaginationBar } from "./WantedLinksPaginationBar";
import {
  PAGE_SIZE_OPTIONS,
  SOURCES_PAGE_SIZE,
  TABLE_HEADER_CLASS,
  TABLE_ROW_CLASS,
  WANTED_LINKS_ERROR_ID,
  targetKey,
  type ExpandedKey,
  type SourcesEntry,
} from "./wanted-links-shared";

export function WantedTargetsTab() {
  const navigate = useNavigate();
  const alerts = useAlerts();
  const { t } = useI18n();
  useDismissAlertsOnUnmount([WANTED_LINKS_ERROR_ID]);

  const [pageSize, setPageSize] =
    useState<(typeof PAGE_SIZE_OPTIONS)[number]>(50);
  const [pageIndex, setPageIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<WantedLinkTargetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [parentsFailed, setParentsFailed] = useState(false);
  const [expanded, setExpanded] = useState<Set<ExpandedKey>>(new Set());
  const [sourcesByKey, setSourcesByKey] = useState<
    Record<ExpandedKey, SourcesEntry>
  >({});

  const loadParents = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getCollectorService().items.queryWantedLinkTargets(
        { limit: pageSize, offset: pageIndex * pageSize },
        { key: "source_count", dir: "desc" },
      );
      setTotal(result.total);
      setRows(result.rows);
      setParentsFailed(false);
      alerts.dismiss(WANTED_LINKS_ERROR_ID);
    } catch (error) {
      setParentsFailed(true);
      setTotal(0);
      setRows([]);
      alerts.upsert(WANTED_LINKS_ERROR_ID, {
        tone: "danger",
        message: t("links.loadTargetsError"),
        detail: errorMessage(error),
      });
    } finally {
      setLoading(false);
    }
  }, [alerts, pageIndex, pageSize, t]);

  useEffect(() => {
    void loadParents();
  }, [loadParents]);

  const fetchSources = async (
    row: WantedLinkTargetRow,
    key: ExpandedKey,
    offset: number,
    append: boolean,
  ) => {
    setSourcesByKey((prev) => {
      const existing = prev[key];
      if (
        append &&
        (existing?.kind === "ready" || existing?.kind === "loading-more")
      ) {
        return {
          ...prev,
          [key]: {
            kind: "loading-more",
            rows: existing.rows,
            total: existing.total,
          },
        };
      }
      return { ...prev, [key]: { kind: "loading" } };
    });
    try {
      const result =
        await getCollectorService().items.listWantedLinkTargetSources(
          {
            rawTarget: row.rawTarget,
            resolveStatus: row.resolveStatus,
          },
          { limit: SOURCES_PAGE_SIZE, offset },
        );
      rememberTitles(
        result.rows.map((source) => ({
          id: source.itemId,
          title: source.title,
        })),
      );
      setSourcesByKey((prev) => {
        const existing = prev[key];
        const priorRows =
          append &&
          (existing?.kind === "ready" || existing?.kind === "loading-more")
            ? existing.rows
            : [];
        return {
          ...prev,
          [key]: {
            kind: "ready",
            rows: [...priorRows, ...result.rows],
            total: result.total,
          },
        };
      });
    } catch (error) {
      setSourcesByKey((prev) => ({ ...prev, [key]: { kind: "error" } }));
      alerts.upsert(WANTED_LINKS_ERROR_ID, {
        tone: "danger",
        message: t("links.loadSourcesError"),
        detail: errorMessage(error),
      });
    }
  };

  const toggleExpand = async (row: WantedLinkTargetRow) => {
    const key = targetKey(row.rawTarget, row.resolveStatus);
    const willExpand = !expanded.has(key);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (willExpand) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });

    if (!willExpand) {
      return;
    }

    const existing = sourcesByKey[key];
    if (
      existing?.kind === "ready" ||
      existing?.kind === "loading" ||
      existing?.kind === "loading-more"
    ) {
      return;
    }

    await fetchSources(row, key, 0, false);
  };

  const copyTarget = async (rawTarget: string) => {
    try {
      await navigator.clipboard.writeText(rawTarget);
    } catch (error) {
      alerts.upsert(WANTED_LINKS_ERROR_ID, {
        tone: "danger",
        message: t("links.copyFailed"),
        detail: errorMessage(error),
      });
    }
  };

  const showEmpty = !loading && !parentsFailed && total === 0;

  if (showEmpty) {
    return (
      <Empty
        className="min-h-[min(28rem,60vh)] border border-dashed border-black/10 dark:border-white/10"
        data-testid="wanted-links-empty"
      >
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Link2Off aria-hidden />
          </EmptyMedia>
          <EmptyTitle>{t("links.emptyTargetsTitle")}</EmptyTitle>
          <EmptyDescription>
            {t("links.emptyTargetsDescription")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {t("links.targetsDescription")}
      </p>

      <div className="rounded-lg border border-black/10 dark:border-white/10">
          <Table className="table-fixed">
            <TableHeader className={TABLE_HEADER_CLASS}>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-10 px-2" />
                <TableHead className="px-3">{t("links.targetColumn")}</TableHead>
                <TableHead className="w-28 px-3 text-right">
                  {t("links.sourcesColumn")}
                </TableHead>
                <TableHead className="w-12 px-2" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const key = targetKey(row.rawTarget, row.resolveStatus);
                const isOpen = expanded.has(key);
                const sources = sourcesByKey[key];
                return (
                  <Fragment key={key}>
                    <TableRow className={TABLE_ROW_CLASS}>
                      <TableCell className="px-2 pr-0">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-expanded={isOpen}
                          aria-label={
                            isOpen
                              ? t("links.collapseSources")
                              : t("links.expandSources")
                          }
                          onClick={() => void toggleExpand(row)}
                        >
                          {isOpen ? (
                            <ChevronDown size={16} />
                          ) : (
                            <ChevronRight size={16} />
                          )}
                        </Button>
                      </TableCell>
                      <TableCell className="overflow-hidden px-3 py-2 font-medium whitespace-normal">
                        {row.rawTarget}
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right tabular-nums">
                        {row.sourceCount}
                      </TableCell>
                      <TableCell className="px-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={t("links.copyTargetAria")}
                          title={t("links.copyTargetAria")}
                          onClick={() => void copyTarget(row.rawTarget)}
                        >
                          <Copy size={16} />
                        </Button>
                      </TableCell>
                    </TableRow>
                    {isOpen ? (
                      sources?.kind === "loading" ? (
                        <TableRow className={TABLE_ROW_CLASS}>
                          <TableCell />
                          <TableCell
                            colSpan={3}
                            className="px-3 py-2 text-neutral-500 dark:text-neutral-400"
                          >
                            {t("links.loadingSources")}
                          </TableCell>
                        </TableRow>
                      ) : sources?.kind === "error" ? (
                        <TableRow className={TABLE_ROW_CLASS}>
                          <TableCell />
                          <TableCell
                            colSpan={3}
                            className="px-3 py-2 text-neutral-500 dark:text-neutral-400"
                          >
                            <span className="inline-flex flex-wrap items-center gap-2">
                              {t("links.loadSourcesFail")}
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  void fetchSources(row, key, 0, false)
                                }
                              >
                                {t("common.retry")}
                              </Button>
                            </span>
                          </TableCell>
                        </TableRow>
                      ) : sources?.kind === "ready" ||
                        sources?.kind === "loading-more" ? (
                        <>
                          {sources.rows.map((source) => (
                            <TableRow
                              key={`${key}-${source.itemId}`}
                              className={cn(TABLE_ROW_CLASS, "cursor-pointer")}
                              onClick={() =>
                                navigate(`/item/${source.itemId}`)
                              }
                            >
                              <TableCell />
                              <TableCell
                                colSpan={3}
                                className="overflow-hidden px-3 py-2 whitespace-normal"
                              >
                                <span className="inline-flex items-center gap-2 pl-2 text-neutral-800 dark:text-neutral-200">
                                  <CornerDownRight
                                    size={16}
                                    className="shrink-0 text-neutral-400"
                                    aria-hidden
                                  />
                                  <span className="font-medium">
                                    {source.title}
                                  </span>
                                  {source.folderPath ? (
                                    <span className="text-neutral-500 dark:text-neutral-400">
                                      {source.folderPath}
                                    </span>
                                  ) : null}
                                </span>
                              </TableCell>
                            </TableRow>
                          ))}
                          {sources.rows.length < sources.total ? (
                            <TableRow className={TABLE_ROW_CLASS}>
                              <TableCell />
                              <TableCell
                                colSpan={3}
                                className="px-3 py-2 text-neutral-500 dark:text-neutral-400"
                              >
                                <span className="inline-flex flex-wrap items-center gap-2 pl-2">
                                  {t("links.shownOf", {
                                    shown: sources.rows.length,
                                    total: sources.total,
                                  })}
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={sources.kind === "loading-more"}
                                    onClick={() =>
                                      void fetchSources(
                                        row,
                                        key,
                                        sources.rows.length,
                                        true,
                                      )
                                    }
                                  >
                                    {sources.kind === "loading-more"
                                      ? t("common.loading")
                                      : t("links.showMore")}
                                  </Button>
                                </span>
                              </TableCell>
                            </TableRow>
                          ) : null}
                        </>
                      ) : null
                    ) : null}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>

      <WantedLinksPaginationBar
        total={total}
        pageIndex={pageIndex}
        pageSize={pageSize}
        loading={loading}
        onPageSize={setPageSize}
        onPageIndex={setPageIndex}
      />
    </div>
  );
}
