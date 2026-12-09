import type { VaultContext } from "@collector/core";
import { basename } from "node:path";
import {
  filenameFromMediaSrc,
  type ItemPrintModel,
} from "./item-print-model.js";
import {
  readDataUri,
  resolveVaultRelativePath,
  toDataUri,
} from "./print-vault-paths.js";

export type VideoStillBytes = (
  absolutePath: string,
  filename: string,
) => Promise<Uint8Array | null>;

export type PrintMediaRow = {
  filename: string;
  absolute_path: string;
};

export type PrintHeroMedia = {
  kind: string;
  displayPath?: string | null;
  filePath?: string | null;
} | null;

export async function preloadPrintMediaCaches(options: {
  model: ItemPrintModel;
  vaultPath: string;
  ctx: VaultContext;
  byFilename: Map<string, PrintMediaRow>;
  videoStillBytes: VideoStillBytes;
}): Promise<{
  imageCache: Map<string, string>;
  videoCache: Map<string, string>;
}> {
  const { model, vaultPath, ctx, byFilename, videoStillBytes } = options;
  const imageCache = new Map<string, string>();
  const videoCache = new Map<string, string>();

  const mediaLoads: Array<Promise<void>> = [];
  for (const part of model.bodyParts) {
    if (part.kind !== "media") {
      continue;
    }
    if (part.media.kind === "image") {
      const src = part.media.src;
      mediaLoads.push(
        (async () => {
          if (src.startsWith("data:")) {
            imageCache.set(src, src);
            return;
          }
          const abs = resolveVaultRelativePath(vaultPath, src);
          const exists = await ctx.fs.exists(abs);
          if (exists) {
            imageCache.set(src, await readDataUri(abs));
            return;
          }
          const byName = byFilename.get(filenameFromMediaSrc(src));
          if (!byName) {
            throw new Error(`print image not ready: ${src}`);
          }
          imageCache.set(src, await readDataUri(byName.absolute_path));
        })(),
      );
    } else if (part.media.kind === "videoStill") {
      const src = part.media.src;
      const filename = part.media.filename;
      mediaLoads.push(
        (async () => {
          const abs = resolveVaultRelativePath(vaultPath, src);
          const pathForStill = (await ctx.fs.exists(abs))
            ? abs
            : byFilename.get(filename)?.absolute_path;
          if (!pathForStill) {
            throw new Error(`print video still not ready: ${src}`);
          }
          const still = await videoStillBytes(pathForStill, filename);
          if (!still) {
            throw new Error(`print video still not ready: ${src}`);
          }
          videoCache.set(src, toDataUri(still, "image/webp"));
        })(),
      );
    }
  }
  await Promise.all(mediaLoads);
  return { imageCache, videoCache };
}

export async function resolveHeroDataUri(options: {
  hero: PrintHeroMedia;
  heroSrc: string | null;
  ctx: VaultContext;
  videoStillBytes: VideoStillBytes;
}): Promise<string | null> {
  const { hero, heroSrc, ctx, videoStillBytes } = options;
  if (!heroSrc) {
    return null;
  }
  if (hero?.kind === "video") {
    if (hero.displayPath && (await ctx.fs.exists(hero.displayPath))) {
      return readDataUri(hero.displayPath);
    }
    const stillPath = hero.displayPath ?? hero.filePath;
    if (!stillPath) {
      throw new Error("print hero not ready");
    }
    const still = await videoStillBytes(stillPath, basename(stillPath));
    if (!still) {
      throw new Error("print hero not ready");
    }
    return toDataUri(still, "image/webp");
  }
  if (await ctx.fs.exists(heroSrc)) {
    return readDataUri(heroSrc);
  }
  throw new Error("print hero not ready");
}
