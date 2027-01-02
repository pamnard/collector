import { Switch } from "../../components/ui/switch";
import { useI18n } from "../../i18n";

type Props = {
  enabled: boolean;
  busy: boolean;
  loading: boolean;
  toggleEnabled: (next: boolean) => Promise<void>;
};

export function TelegramEnableSection({
  enabled,
  busy,
  loading,
  toggleEnabled,
}: Props) {
  const { t } = useI18n();
  return (
    <div className="p-4 flex items-center justify-between gap-4">
      <div>
        <p className="font-medium">{t("settings.telegram.enableTitle")}</p>
        <p className="text-neutral-500 dark:text-neutral-400 mt-1">
          {enabled
            ? t("settings.telegram.syncEnabled")
            : t("settings.telegram.syncDisabled")}
        </p>
      </div>
      <Switch
        checked={enabled}
        disabled={busy || loading}
        onCheckedChange={(checked) => {
          void toggleEnabled(checked);
        }}
        aria-label={t("settings.telegram.enableLabel")}
      />
    </div>
  );
}
