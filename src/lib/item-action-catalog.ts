import { translate, type AppLocale } from "@collector/shared";

export type ItemActionId =
  | "move"
  | "rename"
  | "import"
  | "exportPdf"
  | "lint"
  | "delete";

export type ItemActionGroup = "manage" | "modify";

export type ItemActionDef = {
  id: ItemActionId;
  group: ItemActionGroup;
  label: string;
};

const ITEM_ACTION_KEYS = {
  move: "item.actions.move",
  rename: "item.actions.rename",
  import: "item.actions.import",
  exportPdf: "item.actions.exportPdf",
  lint: "item.actions.lint",
  delete: "item.actions.delete",
} as const;

export function getItemActionLabel(
  id: ItemActionId,
  locale: AppLocale = "en",
): string {
  return translate(locale, ITEM_ACTION_KEYS[id]);
}

/** Stable catalog order. More groups/actions land via #289 children. */
export const ITEM_ACTION_ORDER: readonly Omit<ItemActionDef, "label">[] = [
  { id: "move", group: "manage" },
  { id: "rename", group: "modify" },
  { id: "import", group: "modify" },
  { id: "exportPdf", group: "modify" },
  { id: "lint", group: "modify" },
  { id: "delete", group: "modify" },
] as const;

export type ListItemActionsOptions = {
  /**
   * Host discover found at least one extract candidate for this item.
   * Import stays hidden until true (default false).
   */
  importAvailable?: boolean;
};

export function isItemActionEnabled(
  id: ItemActionId,
  options: ListItemActionsOptions = {},
): boolean {
  if (id === "import") {
    return options.importAvailable === true;
  }
  return true;
}

export function listEnabledItemActions(
  options: ListItemActionsOptions = {},
  locale: AppLocale = "en",
): ItemActionDef[] {
  return ITEM_ACTION_ORDER.filter((action) =>
    isItemActionEnabled(action.id, options),
  ).map((action) => ({
    ...action,
    label: getItemActionLabel(action.id, locale),
  }));
}

/** Consecutive same-group actions become one section (for menu separators). */
export function groupItemActions(
  actions: readonly ItemActionDef[],
): ItemActionDef[][] {
  const sections: ItemActionDef[][] = [];
  for (const action of actions) {
    const last = sections[sections.length - 1];
    if (last !== undefined && last[0]?.group === action.group) {
      last.push(action);
    } else {
      sections.push([action]);
    }
  }
  return sections;
}
