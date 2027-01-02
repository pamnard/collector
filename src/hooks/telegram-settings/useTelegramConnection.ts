import { useCallback, useState } from "react";
import { t } from "../../i18n";
import type { getCollectorService } from "../../services/collector-client";

type CollectorService = ReturnType<typeof getCollectorService>;

export type TelegramActionRunner = (fn: () => Promise<void>) => Promise<void>;

/** Manages Telegram bot token credentials, validation, and connection state. */
export function useTelegramConnection(args: {
  service: CollectorService;
  runAction: TelegramActionRunner;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const { service, runAction, onEnabledChange } = args;
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [tokenDraft, setTokenDraft] = useState("");
  const [credReason, setCredReason] = useState<string | null>(null);

  const applyConnectionState = useCallback(
    (next: {
      botUsername: string | null;
      hasToken: boolean;
      credReason: string | null;
    }) => {
      setBotUsername(next.botUsername);
      setHasToken(next.hasToken);
      setCredReason(next.credReason);
    },
    [],
  );

  const saveToken = async () => {
    await runAction(async () => {
      const token = tokenDraft.trim();
      const identity = await service.telegramSync.validateTelegramBotToken({
        token,
      });
      await service.credentials.setCredential({
        pluginId: "telegram",
        key: "bot_token",
        secret: token,
      });
      const settings = await service.telegramSync.updateTelegramSyncSettings({
        bot_username: identity.username,
        enabled: true,
      });
      setBotUsername(settings.bot_username);
      onEnabledChange(settings.enabled);
      setHasToken(true);
      setTokenDraft("");
    });
  };

  const clearToken = async () => {
    if (!window.confirm(t("settings.telegram.confirmClearToken"))) {
      return;
    }
    await runAction(async () => {
      await service.credentials.deleteCredential({
        pluginId: "telegram",
        key: "bot_token",
      });
      const settings = await service.telegramSync.updateTelegramSyncSettings({
        bot_username: null,
        enabled: false,
      });
      setHasToken(false);
      setBotUsername(settings.bot_username);
      onEnabledChange(settings.enabled);
    });
  };

  return {
    botUsername,
    hasToken,
    tokenDraft,
    setTokenDraft,
    credReason,
    applyConnectionState,
    saveToken,
    clearToken,
  };
}
