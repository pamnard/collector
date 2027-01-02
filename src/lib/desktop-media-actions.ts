import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { save } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import type { AlertsApi } from "../components/alerts/alert-store";
import { errorMessage } from "../components/alerts/alert-store";
import { t } from "../i18n";
import { absolutePathForMediaDerive } from "../utils/derived-image-src";
import { isExternalHttpUrl } from "../utils/open-external-url";

export const DESKTOP_MEDIA_COPY_IMAGE_ALERT_ID = "desktop-media-copy-image";
export const DESKTOP_MEDIA_SAVE_ALERT_ID = "desktop-media-save";
export const DESKTOP_MEDIA_OPEN_ALERT_ID = "desktop-media-open";
export const DESKTOP_MEDIA_REVEAL_ALERT_ID = "desktop-media-reveal";
export const DESKTOP_CLIPBOARD_TEXT_ALERT_ID = "desktop-clipboard-text";
export const DESKTOP_EXTERNAL_URL_ALERT_ID = "desktop-external-url";

/**
 * Absolute vault path from a disk path or host `/media/file` / `/media/derive` URL.
 * Returns null for blob/data/dev/external URLs.
 */
export function resolveLocalVaultMediaPath(
  pathOrUrl: string | null | undefined,
): string | null {
  if (!pathOrUrl || !pathOrUrl.trim()) {
    return null;
  }
  return absolutePathForMediaDerive(pathOrUrl.trim());
}

function suggestedNameFromPath(sourcePath: string): string {
  const parts = sourcePath.replace(/\\/g, "/").split("/");
  const name = parts[parts.length - 1] ?? "media";
  return name.length > 0 ? name : "media";
}

function extensionFilter(filename: string): { name: string; extensions: string[] } | null {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) {
    return null;
  }
  const ext = filename.slice(dot + 1).toLowerCase();
  if (!/^[a-z0-9]+$/.test(ext)) {
    return null;
  }
  return { name: ext.toUpperCase(), extensions: [ext] };
}

async function runDesktopAction(options: {
  alerts: Pick<AlertsApi, "upsert" | "dismiss">;
  id: string;
  failMessage: string;
  successMessage?: string;
  run: () => Promise<"cancel" | void>;
}): Promise<void> {
  try {
    const result = await options.run();
    if (result === "cancel" || !options.successMessage) {
      return;
    }
    options.alerts.upsert(options.id, {
      tone: "info",
      dismissible: true,
      message: options.successMessage,
    });
    window.setTimeout(() => options.alerts.dismiss(options.id), 2000);
  } catch (error: unknown) {
    console.error(`[desktop-media] ${options.failMessage}`, { error });
    options.alerts.upsert(options.id, {
      tone: "danger",
      dismissible: true,
      message: options.failMessage,
      detail: errorMessage(error),
    });
  }
}

export async function copyVaultImageToClipboard(
  alerts: Pick<AlertsApi, "upsert" | "dismiss">,
  sourcePath: string,
): Promise<void> {
  await runDesktopAction({
    alerts,
    id: DESKTOP_MEDIA_COPY_IMAGE_ALERT_ID,
    successMessage: t("media.copyImageSuccess"),
    failMessage: t("media.copyImageFail"),
    run: async () => {
      await invoke("copy_image_file_to_clipboard", { sourcePath });
    },
  });
}

export async function saveVaultMediaFileAs(
  alerts: Pick<AlertsApi, "upsert" | "dismiss">,
  sourcePath: string,
  suggestedFilename?: string,
): Promise<void> {
  await runDesktopAction({
    alerts,
    id: DESKTOP_MEDIA_SAVE_ALERT_ID,
    successMessage: t("media.saveFileSuccess"),
    failMessage: t("media.saveFileFail"),
    run: async () => {
      const filename = suggestedFilename?.trim() || suggestedNameFromPath(sourcePath);
      const filter = extensionFilter(filename);
      const destinationPath = await save({
        defaultPath: filename,
        filters: filter ? [filter] : undefined,
      });
      if (!destinationPath) {
        return "cancel";
      }
      await invoke("save_local_media_file", { sourcePath, destinationPath });
    },
  });
}

export async function openVaultMediaInDefaultApp(
  alerts: Pick<AlertsApi, "upsert" | "dismiss">,
  sourcePath: string,
): Promise<void> {
  await runDesktopAction({
    alerts,
    id: DESKTOP_MEDIA_OPEN_ALERT_ID,
    failMessage: t("media.openFileFail"),
    run: async () => {
      await openPath(sourcePath);
    },
  });
}

export async function revealVaultMediaInFileManager(
  alerts: Pick<AlertsApi, "upsert" | "dismiss">,
  sourcePath: string,
): Promise<void> {
  await runDesktopAction({
    alerts,
    id: DESKTOP_MEDIA_REVEAL_ALERT_ID,
    failMessage: t("media.revealFileFail"),
    run: async () => {
      await revealItemInDir(sourcePath);
    },
  });
}

export async function copyTextToClipboard(
  alerts: Pick<AlertsApi, "upsert" | "dismiss">,
  text: string,
  successMessage: string,
  failMessage: string,
): Promise<void> {
  await runDesktopAction({
    alerts,
    id: DESKTOP_CLIPBOARD_TEXT_ALERT_ID,
    successMessage,
    failMessage,
    run: async () => {
      await writeText(text);
    },
  });
}

export async function openExternalHref(
  alerts: Pick<AlertsApi, "upsert" | "dismiss">,
  href: string,
): Promise<void> {
  await runDesktopAction({
    alerts,
    id: DESKTOP_EXTERNAL_URL_ALERT_ID,
    failMessage: t("media.openUrlFail"),
    run: async () => {
      if (!isExternalHttpUrl(href)) {
        throw new Error(t("media.httpOnlyError"));
      }
      await openUrl(href);
    },
  });
}
