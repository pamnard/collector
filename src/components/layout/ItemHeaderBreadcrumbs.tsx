import { Check, Copy, Folder } from "lucide-react";
import { useI18n } from "../../i18n";
import { cn } from "../../lib/utils";
import type { ItemChromeBreadcrumbState } from "./item-chrome/types";
import { folderPathSegments } from "./folder-path-segments";
import { headerPathChrome } from "./header-chrome";

interface ItemHeaderBreadcrumbsProps {
  state: ItemChromeBreadcrumbState | null;
  onFolderSelect: (folderPath: string) => void;
}

function BreadcrumbCopyButton({
  feedback,
  disabled,
  onCopy,
}: {
  feedback: "copied" | "failed" | null;
  disabled: boolean;
  onCopy: () => void;
}) {
  const { t } = useI18n();
  const label =
    feedback === "copied"
      ? t("item.copyIdSuccess")
      : feedback === "failed"
        ? t("item.copyIdFailed")
        : t("item.copyIdAria");

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onCopy}
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors",
        "hover:text-neutral-900 disabled:pointer-events-none disabled:opacity-40",
        "dark:text-neutral-400 dark:hover:text-neutral-100",
        feedback === "copied" && "text-neutral-900 dark:text-neutral-100",
        feedback === "failed" && "text-red-400 dark:text-red-400",
      )}
    >
      {feedback === "copied" ? (
        <Check size={16} aria-hidden />
      ) : (
        <Copy size={16} aria-hidden />
      )}
    </button>
  );
}

export function ItemHeaderBreadcrumbs({
  state,
  onFolderSelect,
}: ItemHeaderBreadcrumbsProps) {
  const { t } = useI18n();
  if (!state) {
    return null;
  }

  const folders = folderPathSegments(state.folderPath);
  const title =
    state.title === null ? null : state.title.trim() || t("item.untitledFallback");

  return (
    <nav
      aria-label={t("header.breadcrumbsAria")}
      className={cn(
        headerPathChrome,
        // pr-1 + size-8: glyph inset ~12px, matches left pl-3
        "flex h-8 min-w-0 flex-1 items-center overflow-hidden pr-1",
      )}
    >
      <ol className="flex min-w-0 flex-1 items-center overflow-hidden text-sm">
        {folders.map((segment, index) => (
          <li
            key={segment.path}
            className="flex max-w-[min(12rem,35%)] shrink-0 items-center overflow-hidden"
          >
            {index === 0 ? (
              <Folder
                size={16}
                className="mr-3 shrink-0 text-neutral-500 dark:text-neutral-400"
                aria-hidden
              />
            ) : (
              <span
                className="mx-[1em] shrink-0 text-neutral-400 dark:text-neutral-500"
                aria-hidden
              >
                /
              </span>
            )}
            <button
              type="button"
              onClick={() => onFolderSelect(segment.path)}
              className="min-w-0 truncate text-neutral-500 transition-colors hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
              title={segment.name}
            >
              {segment.name}
            </button>
          </li>
        ))}
        {/* Fills leftover width up to whatever sits on the right; no artificial max-width. */}
        <li className="flex min-w-0 flex-1 items-center overflow-hidden">
          {folders.length > 0 && (
            <span
              className="mx-[1em] shrink-0 text-neutral-400 dark:text-neutral-500"
              aria-hidden
            >
              /
            </span>
          )}
          {title === null ? (
            <span
              className="h-3 min-w-0 flex-1 animate-pulse rounded bg-neutral-200 dark:bg-neutral-700"
              aria-hidden
            />
          ) : (
            <span
              className="min-w-0 flex-1 truncate font-medium text-neutral-900 dark:text-neutral-100"
              title={title}
            >
              {title}
            </span>
          )}
        </li>
      </ol>
      <BreadcrumbCopyButton
        feedback={state.idCopyFeedback}
        disabled={!state.copyReady}
        onCopy={state.onCopyId}
      />
    </nav>
  );
}
