import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchAvailableUpdate = vi.fn();
const downloadAndInstallUpdate = vi.fn();
const isUpdaterAvailable = vi.fn(() => false);

vi.mock("../services/updater-service", () => ({
  fetchAvailableUpdate: (...args: unknown[]) => fetchAvailableUpdate(...args),
  downloadAndInstallUpdate: (...args: unknown[]) =>
    downloadAndInstallUpdate(...args),
  isUpdaterAvailable: () => isUpdaterAvailable(),
}));

import { useAppUpdater } from "./useAppUpdater";

describe("useAppUpdater", () => {
  beforeEach(() => {
    fetchAvailableUpdate.mockReset();
    downloadAndInstallUpdate.mockReset();
    isUpdaterAvailable.mockReset();
    isUpdaterAvailable.mockReturnValue(false);
  });

  it("reports error when updater is unavailable", async () => {
    const { result } = renderHook(() => useAppUpdater());
    await act(async () => {
      await result.current.checkForUpdates();
    });
    expect(result.current.progress.stage).toBe("error");
  });

  it("marks uptodate when no update is available", async () => {
    isUpdaterAvailable.mockReturnValue(true);
    fetchAvailableUpdate.mockResolvedValue(null);
    const { result } = renderHook(() => useAppUpdater());
    await act(async () => {
      await result.current.checkForUpdates();
    });
    expect(result.current.progress.stage).toBe("uptodate");
  });
});
