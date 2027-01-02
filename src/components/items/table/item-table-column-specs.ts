import { translate, type AppLocale } from "@collector/shared";
import type { DashboardItemSort } from "@collector/api";
import {
  isItemIdSortKey,
  primarySortDirForKey,
} from "@collector/core";
import type { ColumnVisibilitySpec } from "./resolve-column-visibility";

export interface ItemTableColumnSpec extends ColumnVisibilitySpec {
  id: ItemTableColumnId;
  /** Server-side sort key; must also be allowlisted in core (#339). */
  sortKey?: string;
}

export type ItemTableColumnId =
  | "title"
  | "created_at"
  | "content_type"
  | "tags"
  | "updated_at"
  | "actions";

export function getItemTableColumnLabel(
  id: ItemTableColumnId,
  locale: AppLocale = "en",
): string {
  return translate(locale, `table.columns.${id}`);
}

export const ITEM_TABLE_COLUMN_SPECS: readonly ItemTableColumnSpec[] = [
  {
    id: "title",
    defaultVisible: true,
    enableHiding: true,
    sortKey: "title",
  },
  {
    id: "created_at",
    defaultVisible: true,
    enableHiding: true,
    sortKey: "created_at",
  },
  {
    id: "content_type",
    defaultVisible: false,
    enableHiding: true,
    sortKey: "content_type",
  },
  {
    id: "tags",
    defaultVisible: false,
    enableHiding: true,
  },
  {
    id: "updated_at",
    defaultVisible: false,
    enableHiding: true,
    sortKey: "updated_at",
  },
  {
    id: "actions",
    defaultVisible: true,
    enableHiding: false,
  },
] as const;

export function isColumnSortable(spec: ItemTableColumnSpec): boolean {
  return spec.sortKey !== undefined && isItemIdSortKey(spec.sortKey);
}

/** Toggle same column; activate another with its primary direction. */
export function nextDashboardSort(
  current: DashboardItemSort,
  sortKey: string,
): DashboardItemSort {
  if (!isItemIdSortKey(sortKey)) {
    return current;
  }
  if (current.key === sortKey) {
    return {
      key: sortKey,
      dir: current.dir === "asc" ? "desc" : "asc",
    };
  }
  return { key: sortKey, dir: primarySortDirForKey(sortKey) };
}
