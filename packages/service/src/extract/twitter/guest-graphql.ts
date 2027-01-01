/**
 * Unauthenticated X guest GraphQL helpers + optional cookie fallback for
 * `/i/article/{articleEntityId}` -> `statusId` lookup (#1014).
 */

import { asRecord, parseJsonObject } from "../json-unknown.js";
import {
  classifyHttpStatus,
  TWITTER_WEB_ORIGIN,
  twitterUserAgent,
  type TwitterHttpClient,
  type TwitterHttpTextResponse,
} from "./http.js";
import type {
  LoadTwitterCookieSessionResult,
  TwitterFetchErrorCode,
} from "./types.js";

/** Public X web client bearer (non-user app key, paired with guest token). */
export const X_PUBLIC_WEB_BEARER =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

export const ARTICLE_BY_TWEET_ID_QUERY_ID = "cdlQRFp3jA0rkHZOQqZM7Q";
export const ARTICLE_BY_ENTITY_ID_QUERY_ID = "Iy-TSU1r5fJgj7cu_0j_EQ";

const GUEST_ACTIVATE_URLS = [
  "https://api.twitter.com/1.1/guest/activate.json",
  "https://api.x.com/1.1/guest/activate.json",
];

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function hasStaleGuestTokenError(json: Record<string, unknown> | null): boolean {
  const errors = json?.errors;
  if (!Array.isArray(errors)) {
    return false;
  }
  return errors.some((entry) => {
    const rec = asRecord(entry);
    const code = rec?.code;
    return code === 239 || code === 32;
  });
}

export type GuestTokenProvider = (forceRefresh?: boolean) => Promise<string | null>;

export function createGuestTokenProvider(
  client: TwitterHttpClient,
): GuestTokenProvider {
  let cached: string | null = null;

  return async (forceRefresh = false) => {
    if (!forceRefresh && cached !== null) {
      return cached;
    }
    cached = null;
    for (const url of GUEST_ACTIVATE_URLS) {
      const res = await client.postText(url, {
        headers: {
          Authorization: `Bearer ${X_PUBLIC_WEB_BEARER}`,
          "User-Agent": twitterUserAgent(),
          Accept: "application/json",
        },
      });
      if (res.status < 200 || res.status >= 300) {
        continue;
      }
      const json = parseJsonObject(res.text);
      const token = asString(json?.guest_token);
      if (token !== null) {
        cached = token;
        return token;
      }
    }
    return null;
  };
}

function guestGraphqlHeaders(guestToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${X_PUBLIC_WEB_BEARER}`,
    "x-guest-token": guestToken,
    "User-Agent": twitterUserAgent(),
    Accept: "application/json",
  };
}

export function articleByTweetIdUrl(statusId: string): string {
  const vars = encodeURIComponent(JSON.stringify({ restId: statusId }));
  return `https://x.com/i/api/graphql/${ARTICLE_BY_TWEET_ID_QUERY_ID}/ArticleByTweetId?variables=${vars}`;
}

export function articleByEntityIdQueryUrl(articleEntityId: string): string {
  const vars = encodeURIComponent(JSON.stringify({ articleEntityId }));
  return `https://x.com/i/api/graphql/${ARTICLE_BY_ENTITY_ID_QUERY_ID}/ArticleByEntityIdQuery?variables=${vars}`;
}

export type GuestGraphqlJsonResult =
  | { ok: true; json: Record<string, unknown> }
  | {
      ok: false;
      kind: "rate_limited" | "not_found" | "unavailable";
      status: number;
    };

async function runGuestGraphqlGet(
  client: TwitterHttpClient,
  getGuestToken: GuestTokenProvider,
  url: string,
): Promise<GuestGraphqlJsonResult> {
  let token = await getGuestToken(false);
  if (token === null) {
    return { ok: false, kind: "unavailable", status: 0 };
  }

  let res: TwitterHttpTextResponse = await client.getText(
    url,
    guestGraphqlHeaders(token),
  );
  let json = parseJsonObject(res.text);

  if (res.status === 403 || hasStaleGuestTokenError(json)) {
    token = await getGuestToken(true);
    if (token !== null) {
      res = await client.getText(url, guestGraphqlHeaders(token));
      json = parseJsonObject(res.text);
    }
  }

  const statusKind = classifyHttpStatus(res.status);
  if (statusKind === "rate_limited") {
    return { ok: false, kind: "rate_limited", status: res.status };
  }
  if (statusKind === "not_found") {
    return { ok: false, kind: "not_found", status: res.status };
  }
  if (statusKind !== "ok" || !json) {
    return { ok: false, kind: "unavailable", status: res.status };
  }

  return { ok: true, json };
}

export async function fetchArticleByTweetIdGraphql(
  client: TwitterHttpClient,
  getGuestToken: GuestTokenProvider,
  statusId: string,
): Promise<GuestGraphqlJsonResult> {
  return runGuestGraphqlGet(
    client,
    getGuestToken,
    articleByTweetIdUrl(statusId),
  );
}

export type ResolvedArticleEntity = {
  statusId: string;
  username: string | null;
};

export function parseArticleEntityMapping(
  json: Record<string, unknown>,
): ResolvedArticleEntity | null {
  const data = asRecord(json.data) ?? json;
  const container = asRecord(data.article_result_by_rest_id);
  const result = asRecord(container?.result);
  if (!result) {
    return null;
  }
  const metadata = asRecord(result.metadata);
  const tweetResults = asRecord(metadata?.tweet_results);
  const statusId =
    asString(tweetResults?.rest_id) ??
    asString(asRecord(tweetResults?.result)?.rest_id);
  if (statusId === null || !/^\d+$/.test(statusId)) {
    return null;
  }
  const authorRes = asRecord(asRecord(metadata?.author_results)?.result);
  const username =
    asString(asRecord(authorRes?.core)?.screen_name) ??
    asString(asRecord(authorRes?.legacy)?.screen_name);

  return { statusId, username };
}

export type ResolveArticleEntityResult =
  | { ok: true; value: ResolvedArticleEntity }
  | { ok: false; code: TwitterFetchErrorCode; message: string };

/**
 * Resolve `/i/article/{articleEntityId}` -> wrapping `{ statusId, username }`.
 * Tries guest POST first; if X refuses guest access (404), falls back to
 * local Chrome/Chromium session cookies when available.
 */
export async function resolveArticleEntityToTweet(
  client: TwitterHttpClient,
  getGuestToken: GuestTokenProvider,
  articleEntityId: string,
  loadCookieSession?: () => Promise<LoadTwitterCookieSessionResult>,
): Promise<ResolveArticleEntityResult> {
  const token = await getGuestToken(false);
  if (token !== null) {
    const guestRes = await client.postText(
      `https://api.x.com/graphql/${ARTICLE_BY_ENTITY_ID_QUERY_ID}/ArticleByEntityIdQuery`,
      {
        headers: {
          ...guestGraphqlHeaders(token),
          "Content-Type": "application/json",
          "x-twitter-active-user": "yes",
          "x-twitter-client-language": "en",
        },
        body: JSON.stringify({
          queryId: ARTICLE_BY_ENTITY_ID_QUERY_ID,
          variables: { articleEntityId },
        }),
      },
    );
    if (classifyHttpStatus(guestRes.status) === "rate_limited") {
      return {
        ok: false,
        code: "rate_limited",
        message: "X rate limited ArticleByEntityIdQuery",
      };
    }
    if (guestRes.status >= 200 && guestRes.status < 300) {
      const json = parseJsonObject(guestRes.text);
      const mapped = json ? parseArticleEntityMapping(json) : null;
      if (mapped) {
        return { ok: true, value: mapped };
      }
    }
  }

  if (loadCookieSession) {
    const sessionRes = await loadCookieSession();
    if (sessionRes.ok) {
      const authRes = await client.getText(
        articleByEntityIdQueryUrl(articleEntityId),
        {
          Authorization: `Bearer ${X_PUBLIC_WEB_BEARER}`,
          "x-csrf-token": sessionRes.session.ct0,
          "x-twitter-auth-type": "OAuth2Session",
          "x-twitter-active-user": "yes",
          "x-twitter-client-language": "en",
          Cookie: sessionRes.session.cookieHeader,
          "User-Agent": twitterUserAgent(),
          Accept: "application/json",
          Referer: `${TWITTER_WEB_ORIGIN}/`,
        },
      );
      const authKind = classifyHttpStatus(authRes.status);
      if (authKind === "rate_limited") {
        return {
          ok: false,
          code: "rate_limited",
          message: "X rate limited authenticated ArticleByEntityIdQuery",
        };
      }
      if (authKind === "ok") {
        const json = parseJsonObject(authRes.text);
        const mapped = json ? parseArticleEntityMapping(json) : null;
        if (mapped) {
          return { ok: true, value: mapped };
        }
        return {
          ok: false,
          code: "not_found",
          message: `Article entity ${articleEntityId} not found`,
        };
      }
    }
  }

  return {
    ok: false,
    code: "login_wall",
    message:
      "X requires a logged-in session to resolve /i/article/{id} to its post",
  };
}
