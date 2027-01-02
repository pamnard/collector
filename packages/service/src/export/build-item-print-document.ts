/**
 * Host-side: load vault item → print model → resolved HTML (#304).
 */

import type { AppLocale } from "@collector/shared";
import {
  listItemMediaWithPaths,
  resolveItemHeroMedia,
  type VaultContext,
} from "@collector/core";
import {
  renderResolvedPrintHtml,
  resolvePrintDocument,
} from "./build-item-print-html.js";
import {
  buildItemPrintModel,
  safePdfBasename,
} from "./item-print-model.js";
import {
  buildGolosTextPrintFontCss,
  buildKatexPrintCss,
} from "./print-assets.js";
import {
  preloadPrintMediaCaches,
  resolveHeroDataUri,
  type VideoStillBytes,
} from "./preload-print-media-caches.js";

export type { VideoStillBytes } from "./preload-print-media-caches.js";

export type BuildItemPrintHtml = (itemId: string) => Promise<{
  html: string;
  filename: string;
  model: ReturnType<typeof buildItemPrintModel>;
}>;

export function createBuildItemPrintHtml(deps: {
  getContext: () => VaultContext;
  resolveActiveVault: () => Promise<{ vault: { id: string }; path: string }>;
  getItem: (itemId: string) => Promise<{
    item: { id: string; title: string };
    content: string | null;
  }>;
  videoStillBytes: VideoStillBytes;
  getLocale?: () => AppLocale;
}): BuildItemPrintHtml {
  return async (itemId) => {
    const { path: vaultPath } = await deps.resolveActiveVault();
    const ctx = deps.getContext();
    const { item, content } = await deps.getItem(itemId);
    const body = content ?? "";
    const hero = await resolveItemHeroMedia(ctx.fs, vaultPath, itemId);
    const heroSrc = hero?.displayPath ?? hero?.filePath ?? null;

    const model = buildItemPrintModel({
      title: item.title,
      body,
      heroSrc,
    });

    const mediaRows = await listItemMediaWithPaths(ctx, vaultPath, itemId);
    const byFilename = new Map(
      mediaRows.map((row) => [row.filename, row] as const),
    );

    const { imageCache, videoCache } = await preloadPrintMediaCaches({
      model,
      vaultPath,
      ctx,
      byFilename,
      videoStillBytes: deps.videoStillBytes,
    });

    const heroDataUri = await resolveHeroDataUri({
      hero,
      heroSrc,
      ctx,
      videoStillBytes: deps.videoStillBytes,
    });

    const referenced = new Set(model.referencedFilenames);
    const resolved = resolvePrintDocument(model, {
      fontCss: buildGolosTextPrintFontCss(),
      katexCss: buildKatexPrintCss(),
      heroDataUri,
      imageDataUri: (src) =>
        src.startsWith("data:") ? src : (imageCache.get(src) ?? null),
      videoStillDataUri: (src) =>
        src.startsWith("data:") ? src : (videoCache.get(src) ?? null),
    });

    const html = renderResolvedPrintHtml(resolved, deps.getLocale?.() ?? "en");
    for (const row of mediaRows) {
      if (
        !referenced.has(row.filename) &&
        row.filename !== "cover.webp" &&
        !heroSrc?.endsWith(row.filename) &&
        html.includes(row.filename)
      ) {
        throw new Error(
          `print HTML leaked gallery-only media: ${row.filename}`,
        );
      }
    }

    return {
      html,
      filename: `${safePdfBasename(item.title, itemId)}.pdf`,
      model,
    };
  };
}
