import { beforeEach, describe, expect, it, vi } from "vitest";

const isTauri = vi.fn(() => false);
const check = vi.fn();
const relaunch = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => isTauri(),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: (...args: unknown[]) => check(...args),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: (...args: unknown[]) => relaunch(...args),
}));

import {
  downloadAndInstallUpdate,
  fetchAvailableUpdate,
  isUpdaterAvailable,
} from "./updater-service";

describe("updater-service", () => {
  beforeEach(() => {
    isTauri.mockReset();
    check.mockReset();
    relaunch.mockReset();
    isTauri.mockReturnValue(false);
  });

  it("is unavailable outside Tauri", async () => {
    expect(isUpdaterAvailable()).toBe(false);
    await expect(fetchAvailableUpdate()).resolves.toBeNull();
  });

  it("checks for updates inside Tauri", async () => {
    isTauri.mockReturnValue(true);
    const update = { version: "9.9.9" };
    check.mockResolvedValue(update);
    await expect(fetchAvailableUpdate()).resolves.toBe(update);
    expect(check).toHaveBeenCalled();
  });

  it("downloads via update.downloadAndInstall then relaunches", async () => {
    isTauri.mockReturnValue(true);
    const progress = vi.fn();
    const downloadAndInstall = vi.fn(async (onEvent) => {
      onEvent({ event: "Started", data: { contentLength: 100 } });
      onEvent({ event: "Progress", data: { chunkLength: 40 } });
      onEvent({ event: "Finished" });
    });
    const update = { downloadAndInstall };
    await downloadAndInstallUpdate(update as never, progress);
    expect(downloadAndInstall).toHaveBeenCalled();
    expect(relaunch).toHaveBeenCalled();
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ stage: "installing" }),
    );
  });
});