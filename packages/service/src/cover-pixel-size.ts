/**
 * Cover file pixel size via isolated sharp worker — host-only one-time backfill (#822 / #1016).
 * Never import from the browser `@collector/service` barrel (Vite pulls host code).
 */

import type { ItemThumbnailPixelSize } from "@collector/api";
import { coverPixelSizeSchema } from "@collector/shared";
import {
  getDefaultSharpWorkerClient,
  isDeterministicImageDecodeError,
} from "./host/sharp-worker-client.js";

function isMissingOrNonRegularFileError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "EISDIR";
}

export async function readCoverPixelSize(
  absolutePath: string,
): Promise<ItemThumbnailPixelSize | null> {
  let meta;
  try {
    meta = await getDefaultSharpWorkerClient().readMetadata(absolutePath);
  } catch (error) {
    if (
      isDeterministicImageDecodeError(error) ||
      isMissingOrNonRegularFileError(error)
    ) {
      console.warn(
        "[cover-pixel-size] skipping undecodable or missing media metadata",
        {
          absolutePath,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      return null;
    }
    throw error;
  }
  const parsed = coverPixelSizeSchema.safeParse({
    width: meta.width,
    height: meta.height,
  });
  if (!parsed.success) {
    console.warn(
      "[cover-pixel-size] cover metadata missing positive width/height",
      { absolutePath, width: meta.width, height: meta.height },
    );
    return null;
  }
  return parsed.data;
}
