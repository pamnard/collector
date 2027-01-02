import { describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { DEFAULT_APP_SETTINGS, type AppLocale } from "@collector/shared";
import { I18nProvider } from "../i18n";
import { SettingsGeneralSection } from "./SettingsGeneralSection";

const { mockSetLocale, mockLocaleState } = vi.hoisted(() => ({
  mockSetLocale: vi.fn<(locale: AppLocale) => Promise<void>>(),
  mockLocaleState: { locale: "en" as AppLocale },
}));

vi.mock("@tauri-apps/api/app", () => ({
  getName: vi.fn(async () => "Collector"),
}));

vi.mock("../hooks/useLocale", () => ({
  useLocale: () => ({
    locale: mockLocaleState.locale,
    setLocale: mockSetLocale,
  }),
}));

vi.mock("../components/layout/AppLayout", () => ({
  useShell: () => ({ refreshVault: vi.fn() }),
}));

vi.mock("../services/collector-client", () => ({
  getCollectorService: () => ({
    boot: {
      getDataDirectory: async () => "/tmp/collector-data",
    },
    vaults: {
      listVaults: async () => [
        { id: "v1", name: "Main", path: "/tmp/vault", is_default: true },
      ],
      getActiveVaultMeta: async () => ({
        id: "v1",
        name: "Main",
        path: "/tmp/vault",
        is_default: true,
      }),
      switchVault: vi.fn(),
      setDefaultVault: vi.fn(),
    },
    settings: {
      getAppConfigDirectory: async () => "/tmp/collector-config",
      ensureAppSettings: async () => DEFAULT_APP_SETTINGS,
    },
  }),
}));

vi.mock("../components/alerts/AlertBusProvider", () => ({
  useAlerts: () => ({ upsert: vi.fn(), dismiss: vi.fn() }),
  useDismissAlertsOnUnmount: vi.fn(),
}));

beforeEach(() => {
  vi.stubGlobal("__APP_VERSION__", "0.1.45");
  mockLocaleState.locale = "en";
  mockSetLocale.mockReset();
  mockSetLocale.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe("SettingsGeneralSection i18n (#496)", () => {
  it("renders English labels by default and Russian labels when locale is ru", async () => {
    const { rerender } = render(
      <I18nProvider locale="en">
        <SettingsGeneralSection />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Interface language")).toBeTruthy();
      expect(screen.getByText("Default vault")).toBeTruthy();
      expect(screen.getByText("Data directory")).toBeTruthy();
      expect(screen.getByText("Version")).toBeTruthy();
    });

    mockLocaleState.locale = "ru";
    rerender(
      <I18nProvider locale="ru">
        <SettingsGeneralSection />
      </I18nProvider>,
    );

    expect(screen.getByText("Язык интерфейса")).toBeTruthy();
    expect(screen.getByText("Vault по умолчанию")).toBeTruthy();
    expect(screen.getByText("Каталог данных")).toBeTruthy();
    expect(screen.getByText("Версия")).toBeTruthy();
  });
});
