export type ItemDetailMode = "view" | "form" | "source";

/**
 * Address-bar chrome for `/item/*`.
 * `title === null` → only the title slot pulses (cold open); folder + copy stay live.
 */
export type ItemChromeBreadcrumbState = {
  folderPath: string;
  title: string | null;
  idCopyFeedback: "copied" | "failed" | null;
  copyReady: boolean;
  onCopyId: () => void;
};

/** Item stub for chrome (route or ready). */
export type ItemChromeItemRef = {
  id: string;
  title: string;
  folder_path: string;
};

export type ItemChromeDomain = {
  /** Route item id this publish belongs to (set even when item is null). */
  itemId: string;
  status: "loading" | "ready" | "error";
  item: ItemChromeItemRef | null;
  /** True once form values exist (mode switches that need body). */
  formReady: boolean;
  mode: ItemDetailMode;
  isSaving: boolean;
  isDeleting: boolean;
  onView: () => void;
  onForm: () => void;
  onSource: () => void;
  onMove: () => void;
  onRename: () => void;
  onImport: () => void;
  onExportPdf: () => void;
  onLint: () => void;
  onDelete: () => void;
  /** Host discover found import candidates for the open item. */
  importAvailable: boolean;
  onActionsMenuOpenChange: (open: boolean) => void;
};
