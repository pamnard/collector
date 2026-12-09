import { asRecord } from "../json-unknown.js";
import type { TwitterFetchedMedia } from "./types.js";
import { isTwitterMediaCdnUrl } from "./twitter-media-cdn.js";
import { pickBestMp4Variant } from "./twitter-mp4-variant.js";

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Collect CDN media from syndication tweet-result root. */
export function collectStatusMedia(
  root: Record<string, unknown>,
): TwitterFetchedMedia[] {
  const media: TwitterFetchedMedia[] = [];
  const seen = new Set<string>();

  const push = (kind: "image" | "video", url: string | null) => {
    if (url === null || seen.has(url) || !isTwitterMediaCdnUrl(url)) {
      return;
    }
    seen.add(url);
    media.push({ kind, url });
  };

  const photos = root.photos;
  if (Array.isArray(photos)) {
    for (const entry of photos) {
      const rec = asRecord(entry);
      if (!rec) {
        continue;
      }
      push("image", asString(rec.media_url_https) ?? asString(rec.url));
    }
  }

  const entities = asRecord(root.entities);
  const entityMedia = entities?.media;
  if (Array.isArray(entityMedia)) {
    for (const entry of entityMedia) {
      const rec = asRecord(entry);
      if (!rec) {
        continue;
      }
      const type = asString(rec.type);
      if (type === "video" || type === "animated_gif") {
        continue;
      }
      push("image", asString(rec.media_url_https) ?? asString(rec.url));
    }
  }

  const video = asRecord(root.video);
  if (video) {
    push("video", pickBestMp4Variant(video.variants, "src"));
    push("video", asString(video.url));
  }

  const mediaDetails = root.mediaDetails;
  if (Array.isArray(mediaDetails)) {
    for (const entry of mediaDetails) {
      const rec = asRecord(entry);
      if (!rec) {
        continue;
      }
      const type = asString(rec.type);
      if (type === "video" || type === "animated_gif") {
        const videoInfo = asRecord(rec.video_info);
        push("video", pickBestMp4Variant(videoInfo?.variants, "url"));
      } else {
        push("image", asString(rec.media_url_https) ?? asString(rec.url));
      }
    }
  }

  return media;
}
