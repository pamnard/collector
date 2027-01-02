import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { folderPathFromItemPath } from "@collector/shared";
import { t } from "../../../i18n";
import type { AdjacentItemsResult } from "@collector/api";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../../alerts/AlertBusProvider";
import { ITEM_COPY_ALERT_ID } from "../../../lib/item-actions";
import type { ItemHeaderActionsModel } from "../ItemHeaderActions";
import {
  domainForRoute,
  mapDomainToActions,
  mapDomainToBreadcrumbs,
} from "./map-domain-to-actions";
import { routeItemIdFromPathname } from "./route-item-id";
import type {
  ItemChromeBreadcrumbState,
  ItemChromeDomain,
  ItemChromeItemRef,
} from "./types";
import { useItemAdjacent } from "./use-item-adjacent";

interface ItemChromeController {
  publish: (domain: ItemChromeDomain) => void;
  clear: () => void;
}

interface ItemChromeHeaderView {
  breadcrumbs: ItemChromeBreadcrumbState | null;
  actions: ItemHeaderActionsModel | null;
}

interface ItemChromeContextValue {
  activeDomain: ItemChromeDomain | null;
  routeItemId: string | null;
  publish: (domain: ItemChromeDomain) => void;
  clear: () => void;
  adjacent: AdjacentItemsResult | null;
}

const ItemChromeContext = createContext<ItemChromeContextValue | null>(null);
const ItemChromeHeaderContext = createContext<ItemChromeHeaderView | null>(
  null,
);

export function ItemChromeProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const routeItemId = routeItemIdFromPathname(pathname);
  const [domain, setDomain] = useState<ItemChromeDomain | null>(null);
  const [idCopyFeedback, setIdCopyFeedback] = useState<
    "copied" | "failed" | null
  >(null);
  const idCopyFeedbackTimer = useRef<number | null>(null);
  const alerts = useAlerts();
  useDismissAlertsOnUnmount([ITEM_COPY_ALERT_ID]);

  const activeDomain =
    routeItemId === null ? null : domainForRoute(domain, routeItemId);
  const adjacent = useItemAdjacent(activeDomain, routeItemId);

  const publish = useCallback((next: ItemChromeDomain) => {
    setDomain(next);
  }, []);

  const clear = useCallback(() => {
    setDomain(null);
  }, []);

  const clearCopyFeedbackTimer = useCallback(() => {
    if (idCopyFeedbackTimer.current !== null) {
      window.clearTimeout(idCopyFeedbackTimer.current);
      idCopyFeedbackTimer.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearCopyFeedbackTimer();
    };
  }, [clearCopyFeedbackTimer]);

  useEffect(() => {
    setIdCopyFeedback(null);
    alerts.dismiss(ITEM_COPY_ALERT_ID);
    clearCopyFeedbackTimer();
  }, [routeItemId, alerts, clearCopyFeedbackTimer]);

  const dismissIdCopyFeedback = useCallback(() => {
    clearCopyFeedbackTimer();
    setIdCopyFeedback(null);
    alerts.dismiss(ITEM_COPY_ALERT_ID);
  }, [alerts, clearCopyFeedbackTimer]);

  const showCopyFeedback = useCallback(
    (next: "copied" | "failed") => {
      clearCopyFeedbackTimer();
      setIdCopyFeedback(next);
      alerts.upsert(ITEM_COPY_ALERT_ID, {
        tone: next === "failed" ? "danger" : "info",
        message:
          next === "failed" ? t("item.copyIdFailed") : t("item.copyIdSuccess"),
        onDismiss: dismissIdCopyFeedback,
      });
      idCopyFeedbackTimer.current = window.setTimeout(() => {
        setIdCopyFeedback(null);
        alerts.dismiss(ITEM_COPY_ALERT_ID);
        idCopyFeedbackTimer.current = null;
      }, 2000);
    },
    [alerts, clearCopyFeedbackTimer, dismissIdCopyFeedback],
  );

  const onCopyRouteId = useCallback(() => {
    if (routeItemId === null) {
      return;
    }
    void (async () => {
      try {
        await navigator.clipboard.writeText(routeItemId);
        showCopyFeedback("copied");
      } catch (err: unknown) {
        console.error("Item id copy failed", {
          error: err,
          itemId: routeItemId,
        });
        showCopyFeedback("failed");
      }
    })();
  }, [routeItemId, showCopyFeedback]);

  const value = useMemo(
    () => ({
      activeDomain,
      routeItemId,
      publish,
      clear,
      adjacent,
    }),
    [activeDomain, routeItemId, publish, clear, adjacent],
  );

  const headerValue = useMemo(
    () => ({
      breadcrumbs: mapDomainToBreadcrumbs({
        domain: activeDomain,
        routeItemId,
        onCopyRouteId,
        idCopyFeedback,
      }),
      actions: mapDomainToActions({ domain: activeDomain, routeItemId }),
    }),
    [activeDomain, routeItemId, onCopyRouteId, idCopyFeedback],
  );

  return (
    <ItemChromeContext.Provider value={value}>
      <ItemChromeHeaderContext.Provider value={headerValue}>
        {children}
      </ItemChromeHeaderContext.Provider>
    </ItemChromeContext.Provider>
  );
}

function useItemChromeContext(): ItemChromeContextValue {
  const context = useContext(ItemChromeContext);
  if (!context) {
    throw new Error("useItemChrome* must be used within ItemChromeProvider");
  }
  return context;
}

export function useItemChrome(): ItemChromeController {
  const { publish, clear } = useItemChromeContext();
  return useMemo(() => ({ publish, clear }), [publish, clear]);
}

export function useItemChromeHeader(): ItemChromeHeaderView {
  const header = useContext(ItemChromeHeaderContext);
  if (!header) {
    throw new Error("useItemChromeHeader must be used within ItemChromeProvider");
  }
  return header;
}

export function useItemChromeAdjacent(): AdjacentItemsResult | null {
  return useItemChromeContext().adjacent;
}

/**
 * Item ref for footer hooks. On `/item/*` returns a route stub immediately
 * so adjacent/links can start before getItemById; null on error.
 */
export function useItemChromeItem(): ItemChromeItemRef | null {
  const { activeDomain, routeItemId } = useItemChromeContext();
  if (routeItemId === null || activeDomain?.status === "error") {
    return null;
  }
  if (activeDomain?.item) {
    return activeDomain.item;
  }
  return {
    id: routeItemId,
    title: "",
    folder_path: folderPathFromItemPath(routeItemId),
  };
}

/** Folder path for sidebar highlight; from domain or route id on `/item/*`. */
export function useItemChromeFolderPath(): string | null {
  const { activeDomain, routeItemId } = useItemChromeContext();
  if (routeItemId === null) {
    return null;
  }
  return (
    activeDomain?.item?.folder_path ?? folderPathFromItemPath(routeItemId)
  );
}
