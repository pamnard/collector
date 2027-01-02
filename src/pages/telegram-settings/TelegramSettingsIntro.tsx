import { TelegramBrandIcon } from "../../components/TelegramBrandIcon";
import { useI18n } from "../../i18n";

type Props = {
  credReason: string | null;
};

export function TelegramSettingsIntro({ credReason }: Props) {
  const { t } = useI18n();
  return (
    <>
      <div className="p-4 flex items-center gap-3">
        <TelegramBrandIcon className="size-6 text-[#26A5E4]" />
        <div>
          <p className="font-medium">{t("settings.telegram.title")}</p>
          <p className="text-neutral-500 dark:text-neutral-400 mt-1">
            {t("settings.telegram.subtitle")}
          </p>
        </div>
      </div>

      {credReason ? (
        <div className="p-4 text-amber-700 dark:text-amber-300">
          {credReason}
        </div>
      ) : null}

      <div className="p-4">
        <p className="font-medium">{t("settings.telegram.howToTitle")}</p>
        <ol className="list-decimal list-inside text-neutral-500 dark:text-neutral-400 space-y-1 mt-1">
          <li>{t("settings.telegram.howToSteps.step1")}</li>
          <li>{t("settings.telegram.howToSteps.step2")}</li>
          <li>{t("settings.telegram.howToSteps.step3")}</li>
          <li>{t("settings.telegram.howToSteps.step4")}</li>
        </ol>
      </div>
    </>
  );
}
