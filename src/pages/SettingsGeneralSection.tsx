import { useCallback, useEffect, useMemo, useState } from "react";
import { getName } from "@tauri-apps/api/app";
import { APP_LOCALES, isAppLocale, type VaultMeta } from "@collector/shared";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../components/alerts/AlertBusProvider";
import { errorMessage } from "../services/runtime-error";
import { useShell } from "../components/layout/AppLayout";
import { useLocale } from "../hooks/useLocale";
import { useI18n } from "../i18n";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { getCollectorService } from "../services/collector-client";

const SETTINGS_GENERAL_ERROR_ID = "settings-general-error";

export function SettingsGeneralSection() {
  const alerts = useAlerts();
  useDismissAlertsOnUnmount([SETTINGS_GENERAL_ERROR_ID]);
  const { refreshVault } = useShell();
  const { locale, setLocale } = useLocale();
  const { t } = useI18n();
  const [dataDir, setDataDir] = useState<string | null>(null);
  const [configDir, setConfigDir] = useState<string | null>(null);
  const [appName, setAppName] = useState<string | null>(null);
  const [vaults, setVaults] = useState<VaultMeta[]>([]);
  const [activeVaultId, setActiveVaultId] = useState<string | null>(null);
  const [isSavingVault, setIsSavingVault] = useState(false);

  const loadSettings = useCallback(async () => {
    const [directory, loadedVaults, activeVault, preferencesDir, name] =
      await Promise.all([
        getCollectorService().boot.getDataDirectory(),
        getCollectorService().vaults.listVaults(),
        getCollectorService().vaults.getActiveVaultMeta(),
        getCollectorService().settings.getAppConfigDirectory(),
        getName(),
      ]);
    setDataDir(directory);
    setConfigDir(preferencesDir);
    setVaults(loadedVaults);
    setActiveVaultId(activeVault.id);
    setAppName(name);
  }, []);

  useEffect(() => {
    loadSettings().catch((err: unknown) => {
      alerts.upsert(SETTINGS_GENERAL_ERROR_ID, {
        tone: "danger",
        message: errorMessage(err),
      });
    });
  }, [alerts, loadSettings]);

  const handleVaultChange = async (vaultId: string) => {
    setIsSavingVault(true);
    alerts.dismiss(SETTINGS_GENERAL_ERROR_ID);

    try {
      await getCollectorService().vaults.switchVault(vaultId);
      await getCollectorService().vaults.setDefaultVault(vaultId);
      await loadSettings();
      refreshVault();
      setActiveVaultId(vaultId);
    } catch (err: unknown) {
      alerts.upsert(SETTINGS_GENERAL_ERROR_ID, {
        tone: "danger",
        message: errorMessage(err),
      });
    } finally {
      setIsSavingVault(false);
    }
  };

  const languageItems = useMemo(
    () =>
      APP_LOCALES.map((code) => ({
        value: code,
        label: t(`settings.general.languageNames.${code}`),
      })),
    [t],
  );

  const vaultItems = useMemo(
    () =>
      vaults.map((vault) => ({
        value: vault.id,
        label: vault.is_default
          ? t("settings.general.vaultDefaultSuffix", { name: vault.name })
          : vault.name,
      })),
    [t, vaults],
  );

  const handleLanguageChange = (next: unknown) => {
    if (!isAppLocale(next)) {
      return;
    }
    alerts.dismiss(SETTINGS_GENERAL_ERROR_ID);
    void setLocale(next).catch((err: unknown) => {
      alerts.upsert(SETTINGS_GENERAL_ERROR_ID, {
        tone: "danger",
        message: errorMessage(err),
      });
    });
  };

  return (
    <>
      <div className="p-4">
        <p className="font-medium">{t("settings.general.languageLabel")}</p>
        <Select
          value={locale}
          onValueChange={handleLanguageChange}
          items={languageItems}
        >
          <SelectTrigger
            className="mt-2 w-full"
            aria-label={t("settings.general.languageLabel")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start">
            {languageItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="p-4">
        <p className="font-medium">{t("settings.general.defaultVaultLabel")}</p>
        {vaults.length > 0 && activeVaultId ? (
          <Select
            value={activeVaultId}
            disabled={isSavingVault}
            onValueChange={(next) => {
              if (typeof next !== "string") {
                throw new Error(t("settings.general.vaultIdMustBeString"));
              }
              void handleVaultChange(next);
            }}
            items={vaultItems}
          >
            <SelectTrigger className="mt-2 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="start">
              {vaultItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-neutral-500 mt-1">{t("common.loading")}</p>
        )}
      </div>

      <div className="p-4">
        <p className="font-medium">{t("settings.general.dataDirectoryLabel")}</p>
        {appName && (
          <p className="text-neutral-500 dark:text-neutral-400 mt-1">
            {t("settings.general.environmentLabel", {
              env: appName.includes("Dev") ? "dev" : "release",
            })}
          </p>
        )}
        {dataDir ? (
          <p className="text-neutral-500 dark:text-neutral-400 mt-1 break-all">
            {dataDir}
          </p>
        ) : (
          <p className="text-neutral-500 mt-1">{t("common.loading")}</p>
        )}
      </div>

      <div className="p-4">
        <p className="font-medium">{t("settings.general.appSettingsLabel")}</p>
        {configDir ? (
          <p className="text-neutral-500 dark:text-neutral-400 mt-1 break-all">
            {configDir}/settings.json
          </p>
        ) : (
          <p className="text-neutral-500 mt-1">{t("common.loading")}</p>
        )}
      </div>

      <div className="p-4">
        <p className="font-medium">{t("settings.general.versionLabel")}</p>
        <p className="text-neutral-500 dark:text-neutral-400 mt-1">
          {__APP_VERSION__}
        </p>
      </div>
    </>
  );
}
