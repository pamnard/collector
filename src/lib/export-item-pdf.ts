import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { buildHostExportItemPdfUrl } from "@collector/shared";
import type { AlertsApi } from "../components/alerts/alert-store";
import { t } from "../i18n";
import { getCollectorService } from "../services/collector-client";
import { getHostMediaCredentials } from "../utils/asset-src";

export const ITEM_EXPORT_PDF_SUCCESS_ID = "item-export-pdf-success";
export const ITEM_EXPORT_PDF_ENQUEUE_ERROR_ID = "item-export-pdf-enqueue-error";

const activeWaits = new Set<string>();

async function savePdfBytes(filename: string, bytes: Uint8Array): Promise<boolean> {
  const path = await save({
    defaultPath: filename,
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (!path) {
    return false;
  }
  await invoke("save_pdf_file", {
    path,
    bytes: Array.from(bytes),
  });
  return true;
}

async function fetchExportPdfBytes(
  downloadPath: string,
): Promise<Uint8Array> {
  const host = getHostMediaCredentials();
  if (!host) {
    throw new Error("host media credentials required for PDF download");
  }
  const url = buildHostExportItemPdfUrl(
    host.baseUrl,
    host.token,
    downloadPath,
  );
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `PDF download failed: HTTP ${response.status} ${response.statusText}`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

async function waitAndDownload(
  jobId: string,
  alerts: Pick<AlertsApi, "upsert">,
): Promise<void> {
  if (activeWaits.has(jobId)) {
    return;
  }
  activeWaits.add(jobId);
  try {
    const startedAt = Date.now();
    let delayMs = 50;
    while (Date.now() - startedAt < 5 * 60 * 1000) {
      const snap = await getCollectorService().items.getExportItemPdfJob(jobId);
      if (
        snap.status === "pending" ||
        snap.status === "running"
      ) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        delayMs = Math.min(delayMs * 2, 500);
        continue;
      }
      if (snap.status === "succeeded" && snap.result) {
        const bytes = await fetchExportPdfBytes(snap.result.downloadPath);
        if (bytes.byteLength === 0) {
          throw new Error("PDF download returned empty body");
        }
        const saved = await savePdfBytes(snap.result.filename, bytes);
        if (!saved) {
          return;
        }
        alerts.upsert(ITEM_EXPORT_PDF_SUCCESS_ID, {
          tone: "info",
          dismissible: true,
          message: t("item.actions.pdfReady"),
        });
        return;
      }
      // Permanent failures are surfaced by the global job AlertStack path.
      return;
    }
    console.error("[exportItemPdf] wait timed out", { jobId });
    alerts.upsert(ITEM_EXPORT_PDF_ENQUEUE_ERROR_ID, {
      tone: "danger",
      dismissible: true,
      message: t("item.actions.pdfTimeout"),
      detail: `jobId=${jobId}`,
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[exportItemPdf] download failed", { jobId, error });
    alerts.upsert(ITEM_EXPORT_PDF_ENQUEUE_ERROR_ID, {
      tone: "danger",
      dismissible: true,
      message: t("item.actions.pdfDownloadFailed"),
      detail,
    });
  } finally {
    activeWaits.delete(jobId);
  }
}

/**
 * Enqueue host PDF export and return immediately.
 * Download runs in a module-level waiter so navigation stays free.
 */
export async function enqueueItemPdfExport(
  alerts: Pick<AlertsApi, "upsert">,
  itemId: string,
): Promise<void> {
  try {
    const { jobId } = await getCollectorService().items.exportItemPdf(itemId);
    void waitAndDownload(jobId, alerts);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[exportItemPdf] enqueue failed", { itemId, error });
    alerts.upsert(ITEM_EXPORT_PDF_ENQUEUE_ERROR_ID, {
      tone: "danger",
      dismissible: true,
      message: t("item.actions.pdfEnqueueFailed"),
      detail,
    });
  }
}
