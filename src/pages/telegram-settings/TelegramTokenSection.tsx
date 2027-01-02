import { Input } from "../../components/ui/input";
import { useI18n } from "../../i18n";

type Props = {
  hasToken: boolean;
  botUsername: string | null;
  tokenDraft: string;
  setTokenDraft: (value: string) => void;
  busy: boolean;
  loading: boolean;
  credsAvailable: boolean;
  saveToken: () => Promise<void>;
  clearToken: () => Promise<void>;
};

export function TelegramTokenSection({
  hasToken,
  botUsername,
  tokenDraft,
  setTokenDraft,
  busy,
  loading,
  credsAvailable,
  saveToken,
  clearToken,
}: Props) {
  const { t } = useI18n();
  return (
    <div className="p-4">
      <p className="font-medium">{t("settings.telegram.botTokenTitle")}</p>
      <p className="text-neutral-500 dark:text-neutral-400 mt-1">
        {hasToken
          ? t("settings.telegram.tokenSaved", { botUsername })
          : t("settings.telegram.tokenNotSaved")}
      </p>
      <Input
        type="password"
        autoComplete="off"
        placeholder={
          hasToken
            ? t("settings.telegram.tokenPlaceholderReplace")
            : t("settings.telegram.tokenPlaceholderInitial")
        }
        value={tokenDraft}
        disabled={busy || loading}
        onChange={(e) => setTokenDraft(e.target.value)}
        className="mt-2"
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={
            !credsAvailable || busy || loading || !tokenDraft.trim()
          }
          onClick={() => void saveToken()}
          className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-sm disabled:opacity-50"
        >
          {t("settings.telegram.saveToken")}
        </button>
        <button
          type="button"
          disabled={!credsAvailable || busy || loading || !hasToken}
          onClick={() => void clearToken()}
          className="px-3 py-1.5 rounded-lg border border-black/10 dark:border-white/10 text-sm disabled:opacity-50"
        >
          {t("settings.telegram.clearToken")}
        </button>
      </div>
    </div>
  );
}
