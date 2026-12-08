import { useEffect } from "react";
import { useAppSettings } from "../context/AppSettingsContext";
import { fetchAvailableUpdate } from "../services/updater-service";

export function useCheckUpdatesOnStart() {
  const { settings, setCheckUpdatesOnStart } = useAppSettings();
  return { enabled: settings.check_updates_on_start, setEnabled: setCheckUpdatesOnStart };
}

/**
 * Startup update check for the installed desktop app.
 * Calls onUpdateFound with the remote version when an update is available.
 */
export function useStartupUpdateCheck(
  enabled: boolean,
  onUpdateFound: (version: string) => void,
) {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    void fetchAvailableUpdate()
      .then((update) => {
        if (cancelled || !update) {
          return;
        }
        onUpdateFound(update.version);
      })
      .catch((error: unknown) => {
        console.error("[startupUpdateCheck] failed", error);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, onUpdateFound]);
}
