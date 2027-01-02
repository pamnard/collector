import { useI18n } from "../../i18n";

interface StartupErrorScreenProps {
  message: string;
}

export function StartupErrorScreen({ message }: StartupErrorScreenProps) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen items-center justify-center bg-white dark:bg-neutral-800 p-6 font-sans text-neutral-900 dark:text-neutral-100">
      <div className="w-full max-w-lg space-y-4">
        <h1 className="text-xl font-semibold">{t("startup.errorTitle")}</h1>
        <p className="text-neutral-500 dark:text-neutral-400 text-sm">
          {t("startup.errorDescription")}
        </p>
        <pre className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-red-400 whitespace-pre-wrap text-sm">
          {message}
        </pre>
      </div>
    </div>
  );
}
