import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../components/alerts/alert-store";
import { t } from "../i18n";
import { getCollectorService } from "../services/collector-client";
import { useTelegramAlerts } from "./telegram-settings/useTelegramAlerts";
import { useTelegramConnection } from "./telegram-settings/useTelegramConnection";
import { useTelegramPreferences } from "./telegram-settings/useTelegramPreferences";
import { useTelegramSyncStatus } from "./telegram-settings/useTelegramSyncStatus";

/** Thin façade composing Telegram connection, sync preferences, status, and alerts. */
export function useTelegramSettings() {
  const service = getCollectorService();
  const { clearTelegramAlerts, showTelegramError, showTelegramWarn } =
    useTelegramAlerts();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const runAction = useCallback(
    async (fn: () => Promise<void>) => {
      setBusy(true);
      clearTelegramAlerts();
      try {
        await fn();
      } catch (err: unknown) {
        showTelegramError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [clearTelegramAlerts, showTelegramError],
  );

  const preferences = useTelegramPreferences({
    service,
    runAction,
    showTelegramError,
  });
  const connection = useTelegramConnection({
    service,
    runAction,
    onEnabledChange: preferences.setEnabled,
  });
  const syncStatus = useTelegramSyncStatus({
    service,
    runAction,
    showTelegramWarn,
  });

  const { applyConnectionState } = connection;
  const { applyPreferences } = preferences;
  const { applySyncStatus } = syncStatus;

  const reload = useCallback(async () => {
    clearTelegramAlerts();
    const availability =
      await service.credentials.getCredentialsAvailability();
    const credReason = availability.available
      ? null
      : (availability.reason ?? t("settings.telegram.keychainUnavailable"));

    const [settings, tree, tokenPresent] = await Promise.all([
      service.telegramSync.getTelegramSyncSettings(),
      service.folders.listFolderTree(),
      availability.available
        ? service.credentials.hasCredential({
            pluginId: "telegram",
            key: "bot_token",
          })
        : Promise.resolve(false),
    ]);

    applyConnectionState({
      botUsername: settings.bot_username,
      hasToken: tokenPresent,
      credReason,
    });
    applyPreferences({
      enabled: settings.enabled,
      folderPath: settings.folder_path,
      syncIntervalMs: settings.sync_interval_ms,
      tree,
    });
    applySyncStatus({
      lastSyncAt: settings.last_sync_at,
      lastPullWarnings: settings.last_pull_warnings,
    });
    setLoading(false);
  }, [
    applyConnectionState,
    applyPreferences,
    applySyncStatus,
    clearTelegramAlerts,
    service,
  ]);

  useEffect(() => {
    void reload().catch((err: unknown) => {
      showTelegramError(errorMessage(err));
      setLoading(false);
    });
  }, [reload, showTelegramError]);

  const credsAvailable = connection.credReason === null && !loading;

  return {
    loading,
    busy,
    enabled: preferences.enabled,
    folderPath: preferences.folderPath,
    botUsername: connection.botUsername,
    lastSyncLabel: syncStatus.lastSyncLabel,
    syncIntervalMinutes: preferences.syncIntervalMinutes,
    setSyncIntervalMinutes: preferences.setSyncIntervalMinutes,
    hasToken: connection.hasToken,
    tokenDraft: connection.tokenDraft,
    setTokenDraft: connection.setTokenDraft,
    folderItems: preferences.folderItems,
    credReason: connection.credReason,
    credsAvailable,
    saveToken: connection.saveToken,
    clearToken: connection.clearToken,
    toggleEnabled: preferences.toggleEnabled,
    changeFolder: preferences.changeFolder,
    changeIntervalMinutes: preferences.changeIntervalMinutes,
    syncNow: syncStatus.syncNow,
  };
}
