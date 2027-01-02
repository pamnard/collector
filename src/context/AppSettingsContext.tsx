import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AppLocale, AppSettings } from "@collector/shared";
import { DEFAULT_APP_SETTINGS } from "@collector/shared";
import { mergeAppSettings } from "@collector/core";
import {
  getCollectorService,
  getUiSession,
} from "../services/collector-client";
import { StartupErrorScreen } from "../components/startup/StartupErrorScreen";
import { StartupLoadingScreen } from "../components/startup/StartupLoadingScreen";
import { I18nProvider, readCachedLocale, writeCachedLocale } from "../i18n";
import type { NavFilter, ViewMode } from "../types/ui";
import { navFilterToSetting } from "../types/ui";
import type { Theme } from "../hooks/useTheme";

type StartupState =
  | { status: "loading" }
  | { status: "ready"; settings: AppSettings }
  | { status: "error"; message: string };

interface AppSettingsContextValue {
  ready: boolean;
  settings: AppSettings;
  setTheme: (theme: Theme) => Promise<void>;
  setLocale: (locale: AppLocale) => Promise<void>;
  setViewMode: (mode: ViewMode) => Promise<void>;
  setTableColumnVisibility: (
    table_column_visibility: Record<string, boolean>,
  ) => Promise<void>;
  setNavFilter: (filter: NavFilter) => Promise<void>;
  setNavSearch: (query: string) => Promise<void>;
  setCheckUpdatesOnStart: (enabled: boolean) => Promise<void>;
  setActiveVaultId: (vaultId: string | null) => Promise<void>;
}

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [startupState, setStartupState] = useState<StartupState>({
    status: "loading",
  });
  const [earlyLocale] = useState<AppLocale>(() => readCachedLocale());
  const [settings, setSettings] = useState<AppSettings>(() => ({
    ...DEFAULT_APP_SETTINGS,
    locale: earlyLocale,
  }));

  useEffect(() => {
    let cancelled = false;
    const service = getCollectorService();

    Promise.all([
      service.settings.ensureAppSettings(),
      service.boot.openCollectorDatabase(),
      getUiSession().snapshot.ensureDashboardSnapshot(),
    ])
      .then(([loaded]) => {
        if (cancelled) {
          return;
        }
        setSettings(loaded);
        setStartupState({ status: "ready", settings: loaded });

        void service.boot.ensureCollectorDatabaseHealthy().catch((err) => {
          console.error("[collector] index health check failed:", err);
          if (!cancelled) {
            setStartupState({
              status: "error",
              message: err instanceof Error ? err.message : String(err),
            });
          }
        });
      })
      .catch((err) => {
        console.error("[collector] startup failed:", err);
        if (!cancelled) {
          setStartupState({
            status: "error",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      });

    const sub = service.settings.subscribeAppSettings((next) => {
      if (!cancelled) {
        setSettings(next);
      }
    });
    return () => sub.unsubscribe();
  }, []);

  const patch = useCallback(async (partial: Partial<AppSettings>) => {
    let previous: AppSettings = DEFAULT_APP_SETTINGS;
    setSettings((current) => {
      previous = current;
      return mergeAppSettings(current, partial);
    });
    try {
      const next = await getCollectorService().settings.updateAppSettings(partial);
      setSettings(next);
    } catch (err: unknown) {
      setSettings(previous);
      throw err;
    }
  }, []);

  const value = useMemo<AppSettingsContextValue>(
    () => ({
      ready: true,
      settings,
      setTheme: (theme) => patch({ theme }),
      setLocale: (locale) => patch({ locale }),
      setViewMode: (view_mode) => patch({ view_mode }),
      setTableColumnVisibility: (table_column_visibility) =>
        patch({ table_column_visibility }),
      setNavFilter: (filter) => patch({ nav_filter: navFilterToSetting(filter) }),
      setNavSearch: (nav_search) => patch({ nav_search }),
      setCheckUpdatesOnStart: (check_updates_on_start) =>
        patch({ check_updates_on_start }),
      setActiveVaultId: (active_vault_id) => patch({ active_vault_id }),
    }),
    [patch, settings],
  );

  const activeLocale =
    startupState.status === "ready" ? settings.locale : earlyLocale;

  useEffect(() => {
    if (startupState.status === "ready") {
      writeCachedLocale(settings.locale);
    }
  }, [settings.locale, startupState.status]);

  let content: ReactNode;
  if (startupState.status === "loading") {
    content = <StartupLoadingScreen />;
  } else if (startupState.status === "error") {
    content = <StartupErrorScreen message={startupState.message} />;
  } else {
    content = (
      <AppSettingsContext.Provider value={value}>
        {children}
      </AppSettingsContext.Provider>
    );
  }

  return <I18nProvider locale={activeLocale}>{content}</I18nProvider>;
}

export function useAppSettings(): AppSettingsContextValue {
  const context = useContext(AppSettingsContext);
  if (!context) {
    throw new Error("useAppSettings must be used within AppSettingsProvider");
  }
  return context;
}
