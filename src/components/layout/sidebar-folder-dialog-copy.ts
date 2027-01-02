import { folderLeafName, translate, type AppLocale } from "@collector/shared";
import { isFolderFilter, type NavFilter } from "../../types/ui.ts";

export type SidebarFolderLeafDialog =
  | { kind: "rename"; path: string }
  | { kind: "create"; path: string };

export type FolderLeafNameDialogCopy = {
  title: string;
  description: string;
  confirmLabel: string;
  initialValue: string;
  placeholder: string | undefined;
};

export function folderLeafNameDialogCopy(
  dialog: SidebarFolderLeafDialog,
  locale: AppLocale,
): FolderLeafNameDialogCopy {
  if (dialog.kind === "rename") {
    const leaf = folderLeafName(dialog.path);
    return {
      title: translate(locale, "folder.dialogs.renameTitle"),
      description: translate(locale, "folder.dialogs.renameDescription", {
        leaf,
      }),
      confirmLabel: translate(locale, "common.save"),
      initialValue: leaf,
      placeholder: undefined,
    };
  }
  return {
    title: translate(locale, "folder.dialogs.createTitle"),
    description: translate(locale, "folder.dialogs.createDescription", {
      path: dialog.path,
    }),
    confirmLabel: translate(locale, "common.create"),
    initialValue: "",
    placeholder: translate(locale, "folder.dialogs.namePlaceholder"),
  };
}

export function folderDeleteDialogCopy(
  folderPath: string,
  locale: AppLocale,
): {
  title: string;
  description: string;
} {
  return {
    title: folderLeafName(folderPath),
    description: translate(locale, "folder.dialogs.deleteDescription", {
      path: folderPath,
    }),
  };
}

/** Parent path for the top-level "new folder" dialog — folder filter only. */
export function defaultCreateFolderParentPath(
  activeFilter: NavFilter,
): string {
  if (isFolderFilter(activeFilter)) {
    return activeFilter.folderPath;
  }
  return "";
}
