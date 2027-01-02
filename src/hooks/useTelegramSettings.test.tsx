import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlertBusProvider, useAlertEntries } from "../components/alerts/AlertBusProvider";
import { TELEGRAM_ERROR_ID, TELEGRAM_WARN_ID } from "./telegram-settings/useTelegramAlerts";
import { useTelegramSettings } from "./useTelegramSettings";

const mockService = {
  credentials: {
    getCredentialsAvailability: vi.fn(),
    hasCredential: vi.fn(),
    setCredential: vi.fn(),
    deleteCredential: vi.fn(),
  },
  telegramSync: {
    getTelegramSyncSettings: vi.fn(),
    validateTelegramBotToken: vi.fn(),
    updateTelegramSyncSettings: vi.fn(),
  },
  folders: {
    listFolderTree: vi.fn(),
  },
  syncPlugins: {
    syncNow: vi.fn(),
  },
};

vi.mock("../services/collector-client", () => ({
  getCollectorService: () => mockService,
}));

function wrapper({ children }: { children: ReactNode }) {
  return <AlertBusProvider>{children}</AlertBusProvider>;
}

describe("useTelegramSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockService.credentials.getCredentialsAvailability.mockResolvedValue({
      available: true,
    });
    mockService.credentials.hasCredential.mockResolvedValue(true);
    mockService.telegramSync.getTelegramSyncSettings.mockResolvedValue({
      enabled: true,
      folder_path: "Inbox",
      bot_username: "collector_bot",
      last_sync_at: null,
      sync_interval_ms: 300_000,
      last_pull_warnings: [],
    });
    mockService.folders.listFolderTree.mockResolvedValue([
      { name: "Inbox", path: "Inbox", children: [] },
      { name: "Notes", path: "Notes", children: [] },
    ]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("loads initial connection, preferences, and sync status", async () => {
    const { result } = renderHook(() => useTelegramSettings(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.credsAvailable).toBe(true);
    expect(result.current.credReason).toBeNull();
    expect(result.current.hasToken).toBe(true);
    expect(result.current.botUsername).toBe("collector_bot");
    expect(result.current.enabled).toBe(true);
    expect(result.current.folderPath).toBe("Inbox");
    expect(result.current.syncIntervalMinutes).toBe(5);
    expect(result.current.lastSyncLabel).toBe("ещё не было");
    expect(result.current.folderItems).toEqual([
      { value: "Inbox", label: "Inbox" },
      { value: "Notes", label: "Notes" },
    ]);
  });

  it("handles unavailable credential store", async () => {
    mockService.credentials.getCredentialsAvailability.mockResolvedValue({
      available: false,
      reason: "Keychain locked",
    });

    const { result } = renderHook(() => useTelegramSettings(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.credsAvailable).toBe(false);
    expect(result.current.credReason).toBe("Keychain locked");
    expect(result.current.hasToken).toBe(false);
    expect(mockService.credentials.hasCredential).not.toHaveBeenCalled();
  });

  it("saves and clears bot token", async () => {
    mockService.credentials.hasCredential.mockResolvedValue(false);
    mockService.telegramSync.getTelegramSyncSettings.mockResolvedValue({
      enabled: false,
      folder_path: "Inbox",
      bot_username: null,
      last_sync_at: null,
      sync_interval_ms: 300_000,
      last_pull_warnings: [],
    });
    mockService.telegramSync.validateTelegramBotToken.mockResolvedValue({
      username: "new_bot",
    });
    mockService.credentials.setCredential.mockResolvedValue(undefined);
    mockService.telegramSync.updateTelegramSyncSettings
      .mockResolvedValueOnce({
        bot_username: "new_bot",
        enabled: true,
      })
      .mockResolvedValueOnce({
        bot_username: null,
        enabled: false,
      });
    mockService.credentials.deleteCredential.mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    const { result } = renderHook(() => useTelegramSettings(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setTokenDraft("  secret-token  ");
    });
    await act(async () => {
      await result.current.saveToken();
    });

    expect(mockService.telegramSync.validateTelegramBotToken).toHaveBeenCalledWith({
      token: "secret-token",
    });
    expect(mockService.credentials.setCredential).toHaveBeenCalledWith({
      pluginId: "telegram",
      key: "bot_token",
      secret: "secret-token",
    });
    expect(result.current.hasToken).toBe(true);
    expect(result.current.botUsername).toBe("new_bot");
    expect(result.current.enabled).toBe(true);
    expect(result.current.tokenDraft).toBe("");

    await act(async () => {
      await result.current.clearToken();
    });

    expect(mockService.credentials.deleteCredential).toHaveBeenCalledWith({
      pluginId: "telegram",
      key: "bot_token",
    });
    expect(result.current.hasToken).toBe(false);
    expect(result.current.botUsername).toBeNull();
    expect(result.current.enabled).toBe(false);
  });

  it("updates preferences and validates sync interval", async () => {
    mockService.telegramSync.updateTelegramSyncSettings
      .mockResolvedValueOnce({ enabled: false })
      .mockResolvedValueOnce({ folder_path: "Notes" })
      .mockResolvedValueOnce({ sync_interval_ms: 600_000 });

    const { result } = renderHook(
      () => ({
        settings: useTelegramSettings(),
        alerts: useAlertEntries(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.settings.loading).toBe(false));

    await act(async () => {
      await result.current.settings.toggleEnabled(false);
      await result.current.settings.changeFolder("Notes");
    });

    expect(result.current.settings.enabled).toBe(false);
    expect(result.current.settings.folderPath).toBe("Notes");

    await act(async () => {
      await result.current.settings.changeIntervalMinutes("0");
    });
    expect(
      result.current.alerts.find((a) => a.id === TELEGRAM_ERROR_ID),
    ).toBeDefined();

    await act(async () => {
      await result.current.settings.changeIntervalMinutes("10");
    });
    expect(result.current.settings.syncIntervalMinutes).toBe(10);
  });

  it("runs manual sync and surfaces pull warnings", async () => {
    mockService.syncPlugins.syncNow.mockResolvedValue(undefined);
    mockService.telegramSync.getTelegramSyncSettings
      .mockResolvedValueOnce({
        enabled: true,
        folder_path: "Inbox",
        bot_username: "collector_bot",
        last_sync_at: null,
        sync_interval_ms: 300_000,
        last_pull_warnings: [],
      })
      .mockResolvedValueOnce({
        enabled: true,
        folder_path: "Inbox",
        bot_username: "collector_bot",
        last_sync_at: "2026-08-24T12:00:00.000Z",
        sync_interval_ms: 300_000,
        last_pull_warnings: ["Skipped oversized attachment"],
      });

    const { result } = renderHook(
      () => ({
        settings: useTelegramSettings(),
        alerts: useAlertEntries(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.settings.loading).toBe(false));

    await act(async () => {
      await result.current.settings.syncNow();
    });

    expect(mockService.syncPlugins.syncNow).toHaveBeenCalledWith("telegram");
    expect(result.current.settings.lastSyncLabel).not.toBe("ещё не было");
    expect(
      result.current.alerts.find((a) => a.id === TELEGRAM_WARN_ID)
        ?.message,
    ).toBe("Skipped oversized attachment");
  });
});
