import { asRecord } from "../json-unknown.js";

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Pick highest-bitrate mp4 variant. Uses `>=` so equal bitrates keep the later entry.
 * `srcKey` is `src` for syndication root.video variants, `url` for mediaDetails.
 */
export function pickBestMp4Variant(
  variants: unknown,
  srcKey: "src" | "url",
): string | null {
  if (!Array.isArray(variants)) {
    return null;
  }
  let bestUrl: string | null = null;
  let bestBitrate = -1;
  for (const variant of variants) {
    const rec = asRecord(variant);
    if (!rec) {
      continue;
    }
    const contentType = asString(rec.content_type) ?? "";
    if (!contentType.includes("mp4")) {
      continue;
    }
    const url =
      srcKey === "src"
        ? (asString(rec.src) ?? asString(rec.url))
        : asString(rec.url);
    const bitrate =
      typeof rec.bitrate === "number"
        ? rec.bitrate
        : typeof rec.bit_rate === "number"
          ? rec.bit_rate
          : 0;
    if (url !== null && bitrate >= bestBitrate) {
      bestBitrate = bitrate;
      bestUrl = url;
    }
  }
  return bestUrl;
}

/**
 * Highest-bitrate mp4 among video variants (`bitrate` or `bit_rate`, `url`/`src`).
 */
export function pickHighestBitrateMp4Url(variants: unknown): string | null {
  return pickBestMp4Variant(variants, "src");
}
