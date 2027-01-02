import { useCallback, useMemo, useState } from "react";
import type { FolderTreeNode } from "@collector/core";
import { INBOX_FOLDER_NAME } from "@collector/shared";
import { t } from "../../i18n";
import type { getCollectorService } from "../../services/collector-client";

type CollectorService = ReturnType<typeof getCollectorService>;
import {
  flattenFolders,
  type FolderOption,
} from "../telegram-flatten-folders";
import type { TelegramActionRunner } from "./useTelegramConnection";

function toIntervalMinutes(syncIntervalMs: number): number {
  return Math.max(1, Math.round(syncIntervalMs / 60_000));
}

/** Manages Telegram sync preferences: enabled toggle, target folder, and interval. */
export function useTelegramPreferences(args: {
  service: CollectorService;
  runAction: TelegramActionRunner;
  showTelegramError: (message: string) => void;
}) {
  const { service, runAction, showTelegramError } = args;
  const [enabled, setEnabled] = useState(false);
  const [folderPath, setFolderPath] = useState(INBOX_FOLDER_NAME);
  const [syncIntervalMinutes, setSyncIntervalMinutes] = useState(5);
  const [folders, setFolders] = useState<FolderOption[]>([]);

  const applyPreferences = useCallback(
    (next: {
      enabled: boolean;
      folderPath: string | null;
      syncIntervalMs: number;
      tree: FolderTreeNode[];
    }) => {
      setEnabled(next.enabled);
      setFolderPath(next.folderPath || INBOX_FOLDER_NAME);
      setSyncIntervalMinutes(toIntervalMinutes(next.syncIntervalMs));
      setFolders(flattenFolders(next.tree));
    },
    [],
  );

  const folderItems = useMemo(() => {
    if (folders.length === 0) {
      return [{ value: INBOX_FOLDER_NAME, label: INBOX_FOLDER_NAME }];
    }
    return folders.map((f) => ({ value: f.path, label: f.label }));
  }, [folders]);

  const toggleEnabled = async (next: boolean) => {
    await runAction(async () => {
      const settings = await service.telegramSync.updateTelegramSyncSettings({
        enabled: next,
      });
      setEnabled(settings.enabled);
    });
  };

  const changeFolder = async (next: string) => {
    await runAction(async () => {
      const settings = await service.telegramSync.updateTelegramSyncSettings({
        folder_path: next,
      });
      setFolderPath(settings.folder_path);
    });
  };

  const changeIntervalMinutes = async (raw: string) => {
    const minutes = Number(raw);
    if (!Number.isFinite(minutes) || minutes < 1) {
      showTelegramError(t("settings.telegram.intervalValidationError"));
      return;
    }
    await runAction(async () => {
      const settings = await service.telegramSync.updateTelegramSyncSettings({
        sync_interval_ms: Math.floor(minutes) * 60_000,
      });
      setSyncIntervalMinutes(toIntervalMinutes(settings.sync_interval_ms));
    });
  };

  return {
    enabled,
    setEnabled,
    folderPath,
    syncIntervalMinutes,
    setSyncIntervalMinutes,
    folderItems,
    applyPreferences,
    toggleEnabled,
    changeFolder,
    changeIntervalMinutes,
  };
}
