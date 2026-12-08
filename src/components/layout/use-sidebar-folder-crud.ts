import { useEffect, useRef, useState } from "react";
import type { FolderTreeNode } from "@collector/core";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../alerts/AlertBusProvider";
import type { FolderActionId } from "../../lib/folder-action-catalog";
import type { NavFilter } from "../../types/ui";
import { SIDEBAR_FOLDER_ALERT_IDS } from "./sidebar-folder-alert-ids";
import type { SidebarFolderLeafDialog } from "./sidebar-folder-dialog-copy";
import {
  confirmCreateChildFolder,
  confirmDeleteFolder,
  confirmMoveFolder,
  confirmRenameFolder,
  copyFolderPathToClipboard,
} from "./sidebar-folder-crud-ops";

export type UseSidebarFolderCrudInput = {
  activeFilter: NavFilter;
  onSelect: (filter: NavFilter) => void;
  openCreate: (folderPath?: string) => void;
  /** Live sidebar tree — used to close a leaf dialog whose path vanished. */
  folderTree: FolderTreeNode[];
};

export type UseSidebarFolderCrudResult = {
  moveSourcePath: string | null;
  setMoveSourcePath: (path: string | null) => void;
  createFolderOpen: boolean;
  setCreateFolderOpen: (open: boolean) => void;
  leafDialog: SidebarFolderLeafDialog | null;
  setLeafDialog: (dialog: SidebarFolderLeafDialog | null) => void;
  leafBusy: boolean;
  deleteSourcePath: string | null;
  setDeleteSourcePath: (path: string | null) => void;
  isDeletingFolder: boolean;
  handleFolderAction: (id: FolderActionId, path: string) => void;
  handleConfirmMove: (
    folderPath: string,
    newParentPath: string,
  ) => Promise<void>;
  handleConfirmRename: (
    folderPath: string,
    newLeafName: string,
  ) => Promise<void>;
  handleConfirmCreateChild: (
    parentPath: string,
    leafName: string,
  ) => Promise<void>;
  handleConfirmDelete: (folderPath: string) => Promise<void>;
};

export function folderTreeContainsPath(
  tree: FolderTreeNode[],
  folderPath: string,
): boolean {
  for (const node of tree) {
    if (node.path === folderPath) {
      return true;
    }
    if (folderTreeContainsPath(node.children, folderPath)) {
      return true;
    }
  }
  return false;
}

export function useSidebarFolderCrud({
  activeFilter,
  onSelect,
  openCreate,
  folderTree,
}: UseSidebarFolderCrudInput): UseSidebarFolderCrudResult {
  const alerts = useAlerts();
  const [moveSourcePath, setMoveSourcePath] = useState<string | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [leafDialog, setLeafDialog] = useState<SidebarFolderLeafDialog | null>(
    null,
  );
  const [leafBusy, setLeafBusy] = useState(false);
  const [deleteSourcePath, setDeleteSourcePath] = useState<string | null>(null);
  const [isDeletingFolder, setIsDeletingFolder] = useState(false);
  const leafSubmittingRef = useRef(false);

  useDismissAlertsOnUnmount(SIDEBAR_FOLDER_ALERT_IDS);

  useEffect(() => {
    if (leafBusy || leafDialog === null) {
      return;
    }
    // Empty tree is still loading / wiped — do not treat as "path gone".
    if (folderTree.length === 0) {
      return;
    }
    if (!folderTreeContainsPath(folderTree, leafDialog.path)) {
      setLeafDialog(null);
    }
  }, [folderTree, leafBusy, leafDialog]);

  const handleFolderAction = (id: FolderActionId, path: string) => {
    if (id === "new-note") {
      openCreate(path);
      return;
    }
    if (id === "new-folder") {
      setLeafDialog({ kind: "create", path });
      return;
    }
    if (id === "rename") {
      setLeafDialog({ kind: "rename", path });
      return;
    }
    if (id === "move") {
      setMoveSourcePath(path);
      return;
    }
    if (id === "copy-path") {
      void copyFolderPathToClipboard(alerts, path);
      return;
    }
    if (id === "delete") {
      setDeleteSourcePath(path);
    }
  };

  const handleConfirmMove = async (
    folderPath: string,
    newParentPath: string,
  ) => {
    await confirmMoveFolder({
      alerts,
      activeFilter,
      onSelect,
      folderPath,
      newParentPath,
    });
  };

  const runLeafSubmit = async (
    work: () => Promise<string | undefined>,
    onSuccess: (newPath: string) => void,
  ): Promise<void> => {
    if (leafSubmittingRef.current) {
      return;
    }
    leafSubmittingRef.current = true;
    setLeafBusy(true);
    try {
      const newPath = await work();
      if (newPath === undefined) {
        return;
      }
      onSuccess(newPath);
    } finally {
      leafSubmittingRef.current = false;
      setLeafBusy(false);
    }
  };

  const handleConfirmRename = async (
    folderPath: string,
    newLeafName: string,
  ) => {
    await runLeafSubmit(
      () =>
        confirmRenameFolder({
          alerts,
          activeFilter,
          onSelect,
          folderPath,
          newLeafName,
        }),
      () => {
        setLeafDialog(null);
      },
    );
  };

  const handleConfirmCreateChild = async (
    parentPath: string,
    leafName: string,
  ) => {
    await runLeafSubmit(
      () =>
        confirmCreateChildFolder({
          alerts,
          onSelect,
          parentPath,
          leafName,
        }),
      () => {
        setLeafDialog(null);
        setCreateFolderOpen(false);
      },
    );
  };

  const handleConfirmDelete = async (folderPath: string) => {
    setIsDeletingFolder(true);
    try {
      await confirmDeleteFolder({
        alerts,
        activeFilter,
        onSelect,
        folderPath,
      });
      setDeleteSourcePath(null);
    } finally {
      setIsDeletingFolder(false);
    }
  };

  return {
    moveSourcePath,
    setMoveSourcePath,
    createFolderOpen,
    setCreateFolderOpen,
    leafDialog,
    setLeafDialog,
    leafBusy,
    deleteSourcePath,
    setDeleteSourcePath,
    isDeletingFolder,
    handleFolderAction,
    handleConfirmMove,
    handleConfirmRename,
    handleConfirmCreateChild,
    handleConfirmDelete,
  };
}
