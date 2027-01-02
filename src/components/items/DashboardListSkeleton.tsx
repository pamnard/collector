import { useI18n } from "../../i18n";

const SKELETON_COUNT = 8;

export function DashboardGridSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-8 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: SKELETON_COUNT }, (_, index) => (
        <div
          key={index}
          aria-hidden
          className="min-h-[280px] animate-pulse rounded-lg border border-black/10 dark:border-white/10 bg-white/50 dark:bg-neutral-800/50"
        />
      ))}
    </div>
  );
}

export function DashboardTableSkeleton() {
  const { t } = useI18n();
  return (
    <div className="rounded-lg border border-black/10 dark:border-white/10 overflow-x-auto">
      <table className="w-full table-fixed text-sm">
        <thead className="bg-neutral-100/30 dark:bg-neutral-700/30 text-neutral-500 dark:text-neutral-400">
          <tr>
            <th className="h-10 w-10 px-2" aria-hidden />
            <th className="h-10 px-3 text-left font-medium">
              {t("table.columns.title")}
            </th>
            <th className="h-10 w-28 px-3 text-left font-medium whitespace-nowrap">
              {t("table.columns.created_at")}
            </th>
            <th className="h-10 w-16 px-3 text-right font-medium">
              <span className="sr-only">{t("table.columns.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: SKELETON_COUNT }, (_, index) => (
            <tr key={index} className="border-t border-black/10 dark:border-white/10" aria-hidden>
              <td className="px-2 py-2">
                <div className="size-4 animate-pulse rounded-[4px] bg-neutral-100 dark:bg-neutral-700" />
              </td>
              <td className="px-3 py-2">
                <div className="h-4 w-48 max-w-full animate-pulse rounded-md bg-neutral-100 dark:bg-neutral-700" />
              </td>
              <td className="px-3 py-2">
                <div className="h-4 w-20 animate-pulse rounded-md bg-neutral-100 dark:bg-neutral-700" />
              </td>
              <td className="px-3 py-2" />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
