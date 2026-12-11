/**
 * Parse syndication tweet-result JSON into TwitterFetchSuccess (#954).
 */

import { asRecord } from "../json-unknown.js";
import { parseTwitterTarget } from "./twitter-url-discover.js";
import { canonicalArticleUrl, canonicalStatusUrl } from "./url.js";
import type {
  TwitterFetchSuccess,
} from "./types.js";
import { collectStatusMedia } from "./twitter-status-media.js";

export { isTwitterMediaCdnUrl } from "./twitter-media-cdn.js";
export { pickHighestBitrateMp4Url } from "./twitter-mp4-variant.js";

export type StatusSyndicationArticleTarget = {
  articleId: string;
  /** Author handle for metadata; page fetch should use sourceUrl. */
  username: string | null;
  /** Public article URL (`/i/article/…` or expanded share URL). */
  sourceUrl: string;
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function authorUsernameFromUser(
  user: Record<string, unknown> | null,
): string | null {
  return asString(user?.screen_name) ?? asString(user?.username);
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

function firstExpandedArticleUrl(
  root: Record<string, unknown>,
): { articleId: string; username: string | null; sourceUrl: string } | null {
  const entities = asRecord(root.entities);
  const urls = entities?.urls;
  if (!Array.isArray(urls)) {
    return null;
  }
  for (const entry of urls) {
    const rec = asRecord(entry);
    if (!rec) {
      continue;
    }
    const expanded = asString(rec.expanded_url);
    if (expanded === null) {
      continue;
    }
    const target = parseTwitterTarget(expanded);
    if (target?.kind === "article") {
      return {
        articleId: target.articleId,
        username: target.username,
        sourceUrl: expanded,
      };
    }
  }
  return null;
}

/**
 * When a status syndication payload is an X Article share, resolve the article
 * target (rest_id first, else entities.urls expanded article URL).
 * Page URL prefers `/i/article/…` — `/{user}/article/…` often 404s logged-out.
 */
export function articleTargetFromStatusSyndication(
  json: unknown,
): StatusSyndicationArticleTarget | null {
  const root = asRecord(json);
  if (!root) {
    return null;
  }

  const user = asRecord(root.user);
  const authorUsername = authorUsernameFromUser(user);
  const fromUrls = firstExpandedArticleUrl(root);

  const article = asRecord(root.article);
  const restId = asString(article?.rest_id);
  if (restId !== null) {
    return {
      articleId: restId,
      username: authorUsername,
      sourceUrl:
        fromUrls && fromUrls.articleId === restId
          ? fromUrls.sourceUrl
          : canonicalArticleUrl(restId, null),
    };
  }

  if (fromUrls) {
    return {
      articleId: fromUrls.articleId,
      username: authorUsername ?? fromUrls.username,
      sourceUrl: fromUrls.sourceUrl,
    };
  }

  return null;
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
  const authorUsername = authorUsernameFromUser(user);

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
