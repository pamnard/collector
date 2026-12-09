import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
const save = vi.fn();
const openPath = vi.fn();
const openUrl = vi.fn();
const revealItemInDir = vi.fn();
const writeText = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: (...args: unknown[]) => save(...args),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: (...args: unknown[]) => openPath(...args),
  openUrl: (...args: unknown[]) => openUrl(...args),
  revealItemInDir: (...args: unknown[]) => revealItemInDir(...args),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: (...args: unknown[]) => writeText(...args),
}));

import {
  copyTextToClipboard,
  copyVaultImageToClipboard,
  openExternalHref,
  openVaultMediaInDefaultApp,
  resolveLocalVaultMediaPath,
  revealVaultMediaInFileManager,
  saveVaultMediaFileAs,
} from "./desktop-media-actions";
import { setHostMediaCredentials } from "../utils/asset-src";

describe("resolveLocalVaultMediaPath", () => {
  beforeEach(() => {
    setHostMediaCredentials("http://127.0.0.1:4123", "tok");
  });

  it("returns absolute vault paths as-is", () => {
    expect(resolveLocalVaultMediaPath("/vault/a/b.png")).toBe("/vault/a/b.png");
  });

  it("extracts path from host media URLs", () => {
    const fileUrl =
      "http://127.0.0.1:4123/media/file?path=%2Fvault%2Fa.png&token=tok";
    const deriveUrl =
      "http://127.0.0.1:4123/media/derive?path=%2Fvault%2Fa.png&w=640&token=tok";
    expect(resolveLocalVaultMediaPath(fileUrl)).toBe("/vault/a.png");
    expect(resolveLocalVaultMediaPath(deriveUrl)).toBe("/vault/a.png");
  });

  it("rejects blob/data/external", () => {
    expect(resolveLocalVaultMediaPath("blob:abc")).toBeNull();
    expect(resolveLocalVaultMediaPath("data:image/png;base64,aa")).toBeNull();
    expect(resolveLocalVaultMediaPath("https://cdn.example/a.png")).toBeNull();
  });
});

describe("desktop media actions", () => {
  const alerts = {
    upsert: vi.fn(),
    dismiss: vi.fn(),
  };

  beforeEach(() => {
    invoke.mockReset();
    save.mockReset();
    openPath.mockReset();
    openUrl.mockReset();
    revealItemInDir.mockReset();
    writeText.mockReset();
    alerts.upsert.mockReset();
    alerts.dismiss.mockReset();
  });

  it("copies image via Rust command", async () => {
    invoke.mockResolvedValue(undefined);
    await copyVaultImageToClipboard(alerts, "/vault/a.png");
    expect(invoke).toHaveBeenCalledWith("copy_image_file_to_clipboard", {
      sourcePath: "/vault/a.png",
    });
    expect(alerts.upsert).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tone: "info" }),
    );
  });

  it("saves media through native dialog then Rust copy", async () => {
    save.mockResolvedValue("/tmp/out.png");
    invoke.mockResolvedValue(undefined);
    await saveVaultMediaFileAs(alerts, "/vault/a.png", "photo.png");
    expect(save).toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("save_local_media_file", {
      sourcePath: "/vault/a.png",
      destinationPath: "/tmp/out.png",
    });
  });

  it("opens and reveals vault files", async () => {
    openPath.mockResolvedValue(undefined);
    revealItemInDir.mockResolvedValue(undefined);
    await openVaultMediaInDefaultApp(alerts, "/vault/a.png");
    await revealVaultMediaInFileManager(alerts, "/vault/a.png");
    expect(openPath).toHaveBeenCalledWith("/vault/a.png");
    expect(revealItemInDir).toHaveBeenCalledWith("/vault/a.png");
  });

  it("copies text through clipboard plugin", async () => {
    writeText.mockResolvedValue(undefined);
    await copyTextToClipboard(alerts, "[[note]]", "ok", "fail");
    expect(writeText).toHaveBeenCalledWith("[[note]]");
  });

  it("opens external http links and alerts on failure", async () => {
    openUrl.mockResolvedValue(undefined);
    await openExternalHref(alerts, "https://example.com/a");
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a");

    openUrl.mockRejectedValue(new Error("opener down"));
    await openExternalHref(alerts, "https://example.com/b");
    expect(alerts.upsert).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        tone: "danger",
        message: "Не удалось открыть ссылку",
        detail: "opener down",
      }),
    );
  });

  it("surfaces save failures via AlertStack", async () => {
    save.mockResolvedValue("/tmp/out.png");
    invoke.mockRejectedValue(new Error("disk full"));
    await saveVaultMediaFileAs(alerts, "/vault/a.png");
    expect(alerts.upsert).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        tone: "danger",
        message: "Не удалось сохранить файл",
        detail: "disk full",
      }),
    );
  });
});
