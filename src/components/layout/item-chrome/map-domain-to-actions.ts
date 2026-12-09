import { folderPathFromItemPath } from "@collector/shared";
import { knownTitleById } from "../../../lib/item-known-preview";
import type { ItemHeaderActionsModel } from "../ItemHeaderActions";
import type { ItemChromeBreadcrumbState, ItemChromeDomain } from "./types";

type MapBreadcrumbsInput = {
  domain: ItemChromeDomain | null;
  routeItemId: string | null;
  onCopyRouteId: () => void;
  idCopyFeedback: "copied" | "failed" | null;
};

type MapActionsInput = {
  domain: ItemChromeDomain | null;
  routeItemId: string | null;
};

const NOOP = () => {};

const DISABLED_ACTIONS: ItemHeaderActionsModel = {
  mode: "view",
  isSaving: false,
  isDeleting: false,
  ready: false,
  onView: NOOP,
  onForm: NOOP,
  onSource: NOOP,
  onMove: NOOP,
  onRename: NOOP,
  onImport: NOOP,
  onExportPdf: NOOP,
  onLint: NOOP,
  onDelete: NOOP,
  importAvailable: false,
  onActionsMenuOpenChange: NOOP,
};

/** Ignore a published domain that still belongs to the previous item id. */
export function domainForRoute(
  domain: ItemChromeDomain | null,
  routeItemId: string,
): ItemChromeDomain | null {
  if (domain === null || domain.itemId !== routeItemId) {
    return null;
  }
  if (domain.item !== null && domain.item.id !== routeItemId) {
    return null;
  }
  return domain;
}

/**
 * Address-bar state from route id + optional published domain.
 * Caller must pass domain already filtered with {@link domainForRoute}.
 */
export function mapDomainToBreadcrumbs(
  input: MapBreadcrumbsInput,
): ItemChromeBreadcrumbState | null {
  const { domain, routeItemId, onCopyRouteId, idCopyFeedback } = input;
  if (routeItemId === null) {
    return null;
  }

  const folderPath =
    domain?.item?.folder_path ?? folderPathFromItemPath(routeItemId);

  let title: string | null = null;
  if (domain?.status === "ready" && domain.item !== null) {
    title = domain.item.title;
  } else if (domain?.status === "error") {
    title = domain.item?.title ?? "";
  } else {
    title = knownTitleById(routeItemId);
  }

  const isSaving = domain?.isSaving ?? false;
  return {
    folderPath,
    title,
    idCopyFeedback,
    copyReady: domain?.status !== "error" && !isSaving,
    onCopyId: onCopyRouteId,
  };
}

/** Shell actions for `/item/*`; disabled until formReady. */
export function mapDomainToActions(
  input: MapActionsInput,
): ItemHeaderActionsModel | null {
  const { domain, routeItemId } = input;
  if (routeItemId === null) {
    return null;
  }

  if (domain === null) {
    return DISABLED_ACTIONS;
  }

  return {
    mode: domain.mode,
    isSaving: domain.isSaving,
    isDeleting: domain.isDeleting,
    ready: domain.status === "ready" && domain.formReady,
    onView: domain.onView,
    onForm: domain.onForm,
    onSource: domain.onSource,
    onMove: domain.onMove,
    onRename: domain.onRename,
    onImport: domain.onImport,
    onExportPdf: domain.onExportPdf,
    onLint: domain.onLint,
    onDelete: domain.onDelete,
    importAvailable: domain.importAvailable,
    onActionsMenuOpenChange: domain.onActionsMenuOpenChange,
  };
}
