import { isInboxFolderName, translate, type AppLocale } from "@collector/shared";

export type FolderActionId =
  | "new-note"
  | "new-folder"
  | "rename"
  | "move"
  | "copy-path"
  | "delete";

export type FolderActionGroup = "create" | "manage" | "modify";

export type FolderActionDef = {
  id: FolderActionId;
  group: FolderActionGroup;
  label: string;
};

const FOLDER_ACTION_KEYS = {
  "new-note": "folder.actions.newNote",
  "new-folder": "folder.actions.newFolder",
  move: "folder.actions.move",
  "copy-path": "folder.actions.copyPath",
  rename: "folder.actions.rename",
  delete: "folder.actions.delete",
} as const;

export function getFolderActionLabel(
  id: FolderActionId,
  locale: AppLocale = "en",
): string {
  return translate(locale, FOLDER_ACTION_KEYS[id]);
}

/** Stable catalog order: Create → Manage → Modify. */
export const FOLDER_ACTION_ORDER: readonly Omit<FolderActionDef, "label">[] = [
  { id: "new-note", group: "create" },
  { id: "new-folder", group: "create" },
  { id: "move", group: "manage" },
  { id: "copy-path", group: "manage" },
  { id: "rename", group: "modify" },
  { id: "delete", group: "modify" },
] as const;

function isTopLevelInboxFolder(folderPath: string): boolean {
  return !folderPath.includes("/") && isInboxFolderName(folderPath);
}

export function isFolderActionEnabled(
  id: FolderActionId,
  folderPath: string,
): boolean {
  if (id === "delete" && isTopLevelInboxFolder(folderPath)) {
    return false;
  }
  return true;
}

export function listEnabledFolderActions(
  folderPath: string,
  locale: AppLocale = "en",
): FolderActionDef[] {
  return FOLDER_ACTION_ORDER.filter((action) =>
    isFolderActionEnabled(action.id, folderPath),
  ).map((action) => ({
    ...action,
    label: getFolderActionLabel(action.id, locale),
  }));
}

/** Consecutive same-group actions become one section (for menu separators). */
export function groupFolderActions(
  actions: readonly FolderActionDef[],
): FolderActionDef[][] {
  const sections: FolderActionDef[][] = [];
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
