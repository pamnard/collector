import { useMemo } from "react";
import type { FolderTreeNode } from "@collector/core";
import { useI18n } from "../../i18n";
import {
  isIllegalMoveParent,
  listFolderParentChoices,
} from "../../lib/folder-actions";
import { FolderDestinationDialog } from "./FolderDestinationDialog";

export interface MoveFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folderPath: string;
  tree: FolderTreeNode[];
  onConfirm: (newParentPath: string) => void;
}

export function MoveFolderDialog({
  open,
  onOpenChange,
  folderPath,
  tree,
  onConfirm,
}: MoveFolderDialogProps) {
  const { t } = useI18n();
  const destinations = useMemo(
    () =>
      listFolderParentChoices(tree).map((row) => ({
        path: row.parentPath,
        label: row.label,
        disabled: isIllegalMoveParent(folderPath, row.parentPath),
      })),
    [folderPath, tree],
  );

  return (
    <FolderDestinationDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("folder.dialogs.moveFolderTitle")}
      description={
        <>
          {t("folder.dialogs.moveFolderDescriptionPrefix")}{" "}
          <span className="break-all font-medium text-foreground">
            {folderPath}
          </span>
          {t("folder.dialogs.moveFolderDescriptionSuffix")}
        </>
      }
      destinations={destinations}
      listAriaLabel={t("folder.dialogs.destinationAria")}
      onConfirm={onConfirm}
    />
  );
}
