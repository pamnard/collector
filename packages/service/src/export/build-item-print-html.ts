/**
 * Serialize {@link ItemPrintModel} into a light-theme print HTML document (#304).
 */

import { translate, type AppLocale } from "@collector/shared";
import type {
  ItemPrintInlineMedia,
  ItemPrintModel,
} from "./item-print-model.js";
import { markdownSegmentToHtml } from "./markdown-to-print-html.js";
import { PRINT_LIGHT_THEME_PRINT_CSS } from "./print-light-theme-css.js";

export type ResolvedPrintMedia =
  | { kind: "image"; dataUri: string; alt: string }
  | { kind: "videoStill"; dataUri: string; filename: string; alt: string }
  | {
      kind: "placeholder";
      mediaType: string;
      filename: string;
      alt: string;
    };

export type ResolvedItemPrintDocument = {
  title: string;
  heroDataUri: string | null;
  bodyParts: Array<
    { kind: "markdown"; text: string } | { kind: "media"; media: ResolvedPrintMedia }
  >;
  fontCss: string;
  katexCss: string;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function mediaToHtml(media: ResolvedPrintMedia, locale: AppLocale): string {
  if (media.kind === "image") {
    return `<figure class="print-inline-media"><img src="${media.dataUri}" alt="${escapeHtml(media.alt)}" /></figure>`;
  }
  if (media.kind === "videoStill") {
    const caption = translate(locale, "service.printVideoCaption", {
      filename: media.filename,
    });
    return `<figure class="print-inline-media print-video-still"><img src="${media.dataUri}" alt="${escapeHtml(media.alt || media.filename)}" /><figcaption>${escapeHtml(caption)}</figcaption></figure>`;
  }
  const label = `${media.mediaType}: ${media.filename}`;
  return `<p class="print-media-placeholder">${escapeHtml(label)}</p>`;
}

export function renderResolvedPrintHtml(
  doc: ResolvedItemPrintDocument,
  locale: AppLocale = "en",
): string {
  const bodyHtml = doc.bodyParts
    .map((part) => {
      if (part.kind === "markdown") {
        return markdownSegmentToHtml(part.text);
      }
      return mediaToHtml(part.media, locale);
    })
    .join("\n");

  const heroHtml = doc.heroDataUri
    ? `<header class="print-hero"><img src="${doc.heroDataUri}" alt="" /></header>`
    : "";

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(doc.title)}</title>
<style>
${doc.fontCss}
${doc.katexCss}
${PRINT_LIGHT_THEME_PRINT_CSS}</style>
</head>
<body data-print-theme="light">
<main class="print-root">
${heroHtml}
<h1 class="print-title">${escapeHtml(doc.title)}</h1>
<article class="print-body">
${bodyHtml}
</article>
</main>
</body>
</html>`;
}

export function unresolvedMediaToResolved(
  media: ItemPrintInlineMedia,
  resolve: {
    imageDataUri: (src: string) => string | null;
    videoStillDataUri: (src: string) => string | null;
  },
): ResolvedPrintMedia {
  if (media.kind === "image") {
    const dataUri = resolve.imageDataUri(media.src);
    if (!dataUri) {
      throw new Error(`print image not ready: ${media.src}`);
    }
    return { kind: "image", dataUri, alt: media.alt };
  }
  if (media.kind === "videoStill") {
    const dataUri = resolve.videoStillDataUri(media.src);
    if (!dataUri) {
      throw new Error(`print video still not ready: ${media.src}`);
    }
    return {
      kind: "videoStill",
      dataUri,
      filename: media.filename,
      alt: media.alt,
    };
  }
  return {
    kind: "placeholder",
    mediaType: media.mediaType,
    filename: media.filename,
    alt: media.alt,
  };
}

export function resolvePrintDocument(
  model: ItemPrintModel,
  options: {
    fontCss: string;
    katexCss: string;
    heroDataUri: string | null;
    imageDataUri: (src: string) => string | null;
    videoStillDataUri: (src: string) => string | null;
  },
): ResolvedItemPrintDocument {
  if (model.hero && !options.heroDataUri) {
    throw new Error("print hero not ready");
  }
  const bodyParts: ResolvedItemPrintDocument["bodyParts"] = [];
  for (const part of model.bodyParts) {
    if (part.kind === "markdown") {
      bodyParts.push(part);
      continue;
    }
    bodyParts.push({
      kind: "media",
      media: unresolvedMediaToResolved(part.media, options),
    });
  }
  return {
    title: model.title,
    heroDataUri: options.heroDataUri,
    bodyParts,
    fontCss: options.fontCss,
    katexCss: options.katexCss,
  };
}
