import { useEffect, useRef, useState } from "react";
import type { ExtractCandidate } from "@collector/api";
import type { ItemFile } from "@collector/shared";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../components/alerts/AlertBusProvider";
import {
  useItemChrome,
  type ItemDetailMode,
} from "../components/layout/item-chrome";
import { enqueueItemPdfExport } from "../lib/export-item-pdf";
import {
  ITEM_IMPORT_BUSY_ID,
  ITEM_IMPORT_ERROR_ID,
  lintItemFile,
} from "../lib/item-actions";
import { liveCallback } from "../lib/live-callback";
import { useItemImportFlow } from "./useItemImportFlow";

export type UseItemDetailChromeInput = {
  /** Route item id for this detail page (required to bind chrome domain). */
  itemId: string;
  item: ItemFile | null;
  /** Form session ready for mode switches that need body. */
  formReady: boolean;
  error: string | null;
  mode: ItemDetailMode;
  isSaving: boolean;
  isDeleting: boolean;
  onView: () => void;
  onForm: () => void;
  onSource: () => void;
  onLinted?: () => void;
  onImported?: () => void;
};

export type UseItemDetailChromeResult = {
  deleteConfirmOpen: boolean;
  setDeleteConfirmOpen: (open: boolean) => void;
  renameOpen: boolean;
  setRenameOpen: (open: boolean) => void;
  moveOpen: boolean;
  setMoveOpen: (open: boolean) => void;
  importOpen: boolean;
  setImportOpen: (open: boolean) => void;
  importCandidates: ExtractCandidate[];
  importBusy: boolean;
  confirmImport: (candidate: ExtractCandidate) => Promise<void>;
};

export function useItemDetailChrome(
  input: UseItemDetailChromeInput,
): UseItemDetailChromeResult {
  const { publish, clear } = useItemChrome();
  const alerts = useAlerts();
  useDismissAlertsOnUnmount([ITEM_IMPORT_BUSY_ID, ITEM_IMPORT_ERROR_ID]);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const {
    itemId,
    item,
    formReady,
    error,
    mode,
    isSaving,
    isDeleting,
    onView,
    onForm,
    onSource,
    onLinted,
    onImported,
  } = input;

  // Header chrome republishes only when status fields change — not on every
  // parent render. Mode/import handlers stay live via refs so leave-to-view
  // and menu peek still see current callbacks without unstable effect deps.
  const onViewRef = useRef(onView);
  const onFormRef = useRef(onForm);
  const onSourceRef = useRef(onSource);
  const onLintedRef = useRef(onLinted);
  const onImportedRef = useRef(onImported);
  onViewRef.current = onView;
  onFormRef.current = onForm;
  onSourceRef.current = onSource;
  onLintedRef.current = onLinted;
  onImportedRef.current = onImported;
  const onViewLive = useRef(liveCallback(() => onViewRef.current)).current;
  const onFormLive = useRef(liveCallback(() => onFormRef.current)).current;
  const onSourceLive = useRef(liveCallback(() => onSourceRef.current)).current;

  const {
    importOpen,
    setImportOpen,
    importCandidates,
    importAvailable,
    importBusy,
    refreshImportAvailability,
    handleImport,
    runImport,
  } = useItemImportFlow({
    itemId: item?.id,
    alerts,
    onDone: () => onImportedRef.current?.(),
  });

  const handleImportRef = useRef(handleImport);
  const refreshImportAvailabilityRef = useRef(refreshImportAvailability);
  handleImportRef.current = handleImport;
  refreshImportAvailabilityRef.current = refreshImportAvailability;

  useEffect(() => {
    return () => {
      clear();
    };
  }, [clear]);

  const handleLint = async () => {
    if (!item) {
      return;
    }
    const updated = await lintItemFile(alerts, item.id);
    if (updated === undefined) {
      return;
    }
    onLintedRef.current?.();
  };

  useEffect(() => {
    if (!itemId) {
      clear();
      return;
    }
    // Prefer error over a known-preview seed so failed loads don't look ready.
    const status = error ? "error" : item ? "ready" : "loading";
    publish({
      itemId,
      status,
      item: item
        ? {
            id: item.id,
            title: item.title,
            folder_path: item.folder_path,
          }
        : null,
      formReady,
      mode,
      isSaving,
      isDeleting,
      importAvailable,
      onView: onViewLive,
      onForm: onFormLive,
      onSource: onSourceLive,
      onMove: () => {
        setMoveOpen(true);
      },
      onRename: () => {
        setRenameOpen(true);
      },
      onImport: () => {
        void handleImportRef.current();
      },
      onExportPdf: () => {
        if (!item) {
          return;
        }
        void enqueueItemPdfExport(alerts, item.id);
      },
      onLint: () => {
        void handleLint();
      },
      onDelete: () => {
        setDeleteConfirmOpen(true);
      },
      onActionsMenuOpenChange: (open) => {
        if (open) {
          void refreshImportAvailabilityRef.current();
        }
      },
    });
  }, [
    itemId,
    item,
    formReady,
    error,
    mode,
    isSaving,
    isDeleting,
    importAvailable,
    publish,
    clear,
    onViewLive,
    onFormLive,
    onSourceLive,
    alerts,
  ]);

  return {
    deleteConfirmOpen,
    setDeleteConfirmOpen,
    renameOpen,
    setRenameOpen,
    moveOpen,
    setMoveOpen,
    importOpen,
    setImportOpen,
    importCandidates,
    importBusy,
    confirmImport: runImport,
  };
}
