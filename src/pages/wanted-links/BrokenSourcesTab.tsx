import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileText, Link2Off } from "lucide-react";
import type { BrokenOutgoingSourceRow } from "@collector/api";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../../components/alerts/AlertBusProvider";
import { rememberTitles } from "../../lib/item-known-preview";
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
  BROKEN_OUTGOING_ERROR_ID,
  PAGE_SIZE_OPTIONS,
  TABLE_HEADER_CLASS,
  TABLE_ROW_CLASS,
} from "./wanted-links-shared";

export function BrokenSourcesTab() {
  const navigate = useNavigate();
  const alerts = useAlerts();
  useDismissAlertsOnUnmount([BROKEN_OUTGOING_ERROR_ID]);

  const [pageSize, setPageSize] =
    useState<(typeof PAGE_SIZE_OPTIONS)[number]>(50);
  const [pageIndex, setPageIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<BrokenOutgoingSourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [parentsFailed, setParentsFailed] = useState(false);

  const loadParents = useCallback(async () => {
    setLoading(true);
    try {
      const result =
        await getCollectorService().items.queryBrokenOutgoingLinkSources(
          { limit: pageSize, offset: pageIndex * pageSize },
          { key: "broken_count", dir: "desc" },
        );
      setTotal(result.total);
      rememberTitles(
        result.rows.map((row) => ({ id: row.itemId, title: row.title })),
      );
      setRows(result.rows);
      setParentsFailed(false);
      alerts.dismiss(BROKEN_OUTGOING_ERROR_ID);
    } catch (error) {
      setParentsFailed(true);
      setTotal(0);
      setRows([]);
      alerts.upsert(BROKEN_OUTGOING_ERROR_ID, {
        tone: "danger",
        message: "Не удалось загрузить страницы с битыми ссылками",
        detail: errorMessage(error),
      });
    } finally {
      setLoading(false);
    }
  }, [alerts, pageIndex, pageSize]);

  useEffect(() => {
    void loadParents();
  }, [loadParents]);

  const showEmpty = !loading && !parentsFailed && total === 0;

  if (showEmpty) {
    return (
      <Empty
        className="min-h-[min(28rem,60vh)] border border-dashed border-black/10 dark:border-white/10"
        data-testid="broken-outgoing-empty"
      >
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Link2Off aria-hidden />
          </EmptyMedia>
          <EmptyTitle>Нет заметок с битыми исходящими</EmptyTitle>
          <EmptyDescription>
            У всех заметок исходящие внутренние ссылки ведут на существующие
            цели.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Заметки, у которых есть хотя бы одна битая исходящая внутренняя ссылка.
        Кликни строку — откроется заметка.
      </p>

      <div className="rounded-lg border border-black/10 dark:border-white/10">
          <Table className="table-fixed">
            <TableHeader className={TABLE_HEADER_CLASS}>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-10 px-2" />
                <TableHead className="px-3">Заметка</TableHead>
                <TableHead className="w-28 px-3 text-right">Битые</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.itemId}
                  className={cn(TABLE_ROW_CLASS, "cursor-pointer")}
                  data-testid="broken-outgoing-row"
                  onClick={() => navigate(`/item/${row.itemId}`)}
                >
                  <TableCell className="px-2 pr-0">
                    <span className="inline-flex size-8 items-center justify-center text-neutral-400 dark:text-neutral-500">
                      <FileText size={16} aria-hidden />
                    </span>
                  </TableCell>
                  <TableCell className="overflow-hidden px-3 py-2 whitespace-normal">
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className="font-medium">{row.title}</span>
                      {row.folderPath ? (
                        <span className="text-neutral-500 dark:text-neutral-400">
                          {row.folderPath}
                        </span>
                      ) : null}
                    </span>
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right tabular-nums">
                    {row.brokenCount}
                  </TableCell>
                </TableRow>
              ))}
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
