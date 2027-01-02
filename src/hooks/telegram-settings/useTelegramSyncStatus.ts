import { useCallback, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import type { getCollectorService } from "../../services/collector-client";

type CollectorService = ReturnType<typeof getCollectorService>;
import type { TelegramActionRunner } from "./useTelegramConnection";

/** Manages Telegram last sync timestamp, pull warnings, and manual sync trigger. */
export function useTelegramSyncStatus(args: {
  service: CollectorService;
  runAction: TelegramActionRunner;
  showTelegramWarn: (message: string | null) => void;
}) {
  const { service, runAction, showTelegramWarn } = args;
  const { t, formatDateTime } = useI18n();
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);

  const applySyncStatus = useCallback(
    (next: {
      lastSyncAt: string | null;
      lastPullWarnings: string[] | null | undefined;
    }) => {
      setLastSyncAt(next.lastSyncAt);
      const warnings = next.lastPullWarnings ?? [];
      showTelegramWarn(warnings.length > 0 ? warnings.join("\n") : null);
    },
    [showTelegramWarn],
  );

  const lastSyncLabel = useMemo(() => {
    if (!lastSyncAt) {
      return t("settings.telegram.lastSyncNever");
    }
    return formatDateTime(lastSyncAt);
  }, [formatDateTime, lastSyncAt, t]);

  const syncNow = async () => {
    await runAction(async () => {
      await service.syncPlugins.syncNow("telegram");
      const settings = await service.telegramSync.getTelegramSyncSettings();
      applySyncStatus({
        lastSyncAt: settings.last_sync_at,
        lastPullWarnings: settings.last_pull_warnings,
      });
    });
  };

  return {
    lastSyncLabel,
    applySyncStatus,
    syncNow,
  };
}
