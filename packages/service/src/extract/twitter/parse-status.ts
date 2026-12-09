/**
 * Parse syndication tweet-result JSON into TwitterFetchSuccess (#954).
 */

import { asRecord } from "../json-unknown.js";
import { canonicalStatusUrl } from "./url.js";
import type {
  TwitterFetchSuccess,
} from "./types.js";
import { collectStatusMedia } from "./twitter-status-media.js";

export { isTwitterMediaCdnUrl } from "./twitter-media-cdn.js";

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

/**
 * Syndication appends pic.twitter.com / t.co media short links to `text`.
 * Strip them so merge does not re-queue extract_auto on the same note.
 */
export function stripTrailingMediaShortLinks(text: string): string {
  return text
    .replace(
      /\s*https?:\/\/(?:t\.co\/[A-Za-z0-9]+|pic\.(?:twitter|x)\.com\/[A-Za-z0-9]+)\s*$/gi,
      "",
    )
    .replace(
      /\s*https?:\/\/(?:t\.co\/[A-Za-z0-9]+|pic\.(?:twitter|x)\.com\/[A-Za-z0-9]+)/gi,
      "",
    )
    .trimEnd();
}

/**
 * Map syndication tweet-result JSON to fetch success, or null when unusable.
 */
export function parseStatusFromSyndication(
  json: unknown,
  statusId: string,
  sourceUrl?: string,
): TwitterFetchSuccess | null {
  const root = asRecord(json);
  if (!root) {
    return null;
  }

  const user = asRecord(root.user);
  const authorUsername =
    asString(user?.screen_name) ?? asString(user?.username) ?? null;

  const noteTweet = asRecord(root.note_tweet);
  const rawText =
    asString(root.text) ??
    asString(root.full_text) ??
    asString(noteTweet?.text);
  const text =
    rawText === null
      ? null
      : stripTrailingMediaShortLinks(decodeHtmlEntities(rawText));

  const media = collectStatusMedia(root);
  if ((text === null || text.trim().length === 0) && media.length === 0) {
    return null;
  }

  return {
    kind: "status",
    sourceUrl: sourceUrl ?? canonicalStatusUrl(statusId, authorUsername),
    contentId: statusId,
    authorUsername,
    title: null,
    text,
    media,
  };
}
