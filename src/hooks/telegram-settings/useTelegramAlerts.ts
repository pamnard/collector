import { useCallback } from "react";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../../components/alerts/AlertBusProvider";

export const TELEGRAM_ERROR_ID = "telegram-error";
export const TELEGRAM_WARN_ID = "telegram-warn";

/** Manages Telegram settings error and warning alerts on the shared AlertBus. */
export function useTelegramAlerts() {
  const alerts = useAlerts();
  useDismissAlertsOnUnmount([TELEGRAM_ERROR_ID, TELEGRAM_WARN_ID]);

  const clearTelegramAlerts = useCallback(() => {
    alerts.dismiss(TELEGRAM_ERROR_ID);
    alerts.dismiss(TELEGRAM_WARN_ID);
  }, [alerts]);

  const showTelegramError = useCallback(
    (message: string) => {
      alerts.upsert(TELEGRAM_ERROR_ID, { tone: "danger", message });
    },
    [alerts],
  );

  const showTelegramWarn = useCallback(
    (message: string | null) => {
      if (message) {
        alerts.upsert(TELEGRAM_WARN_ID, { tone: "warning", message });
      } else {
        alerts.dismiss(TELEGRAM_WARN_ID);
      }
    },
    [alerts],
  );

  return {
    clearTelegramAlerts,
    showTelegramError,
    showTelegramWarn,
  };
}
