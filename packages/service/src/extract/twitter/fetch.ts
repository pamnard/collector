/**
 * Multi-layer Twitter/X content fetch (#954).
 * HTTP is injected; CI uses committed fixtures only.
 */

import { parseJsonObject } from "../json-unknown.js";
import {
  createGuestTokenProvider,
  fetchArticleByTweetIdGraphql,
  resolveArticleEntityToTweet,
  type GuestTokenProvider,
} from "./guest-graphql.js";
import {
  classifyHttpStatus,
  createTwitterHttpClient,
  jsonGetHeaders,
  looksLikeLoginRedirectUrl,
  looksLikeLoginWall,
  syndicationGetHeaders,
  type TwitterHttpClient,
} from "./http.js";
import { loadTwitterCookieSession } from "./load-cookie-session.js";
import {
  parseArticleFromFxTwitterJson,
  parseArticleFromGraphqlTweetResult,
  parseArticleFromHtml,
} from "./parse-article.js";
import {
  articleTargetFromStatusSyndication,
  parseStatusFromSyndication,
} from "./parse-status.js";
import { syndicationTweetResultUrl } from "./syndication-token.js";
import type {
  FetchTwitterContentOptions,
  TwitterFetchErrorCode,
  TwitterFetchResult,
  TwitterFetchSuccess,
} from "./types.js";
import {
  canonicalArticleUrl,
  canonicalStatusUrl,
  parseTwitterFetchTarget,
} from "./url.js";
import { parseTwitterTarget } from "./twitter-url-discover.js";

type LayerResult =
  | { kind: "success"; value: TwitterFetchSuccess }
  | {
      kind: "follow_article";
      articleId: string;
      username: string | null;
      sourceUrl: string;
      statusId: string;
    }
  | { kind: "empty"; hint?: TwitterFetchErrorCode }
  | { kind: "fail"; code: TwitterFetchErrorCode; message: string };

async function resolveTco(
  client: TwitterHttpClient,
  code: string,
): Promise<
  | {
      ok: true;
      target:
        | {
            kind: "status";
            statusId: string;
            username: string | null;
            sourceUrl: string;
          }
        | {
            kind: "article";
            articleId: string;
            username: string | null;
            sourceUrl: string;
          };
    }
  | {
      ok: false;
      result:
        | { kind: "empty"; hint?: TwitterFetchErrorCode }
        | { kind: "fail"; code: TwitterFetchErrorCode; message: string };
    }
> {
  const response = await client.getText(`https://t.co/${code}`);
  const statusKind = classifyHttpStatus(response.status);
  if (statusKind === "rate_limited") {
    return {
      ok: false,
      result: {
        kind: "fail",
        code: "rate_limited",
        message: "Twitter rate limited the t.co redirect",
      },
    };
  }
  if (statusKind === "not_found") {
    return {
      ok: false,
      result: {
        kind: "fail",
        code: "not_found",
        message: "t.co short link returned 404",
      },
    };
  }
  if (statusKind !== "ok" && statusKind !== "other") {
    return {
      ok: false,
      result: {
        kind: "empty",
        hint:
          statusKind === "private_or_unavailable"
            ? looksLikeLoginWall(response.text)
              ? "login_wall"
              : "private_or_unavailable"
            : undefined,
      },
    };
  }

  const fromFinal = parseTwitterTarget(response.finalUrl);
  if (fromFinal?.kind === "status") {
    return {
      ok: true,
      target: {
        kind: "status",
        statusId: fromFinal.statusId,
        username: fromFinal.username,
        sourceUrl: canonicalStatusUrl(fromFinal.statusId, fromFinal.username),
      },
    };
  }
  if (fromFinal?.kind === "article") {
    return {
      ok: true,
      target: {
        kind: "article",
        articleId: fromFinal.articleId,
        username: fromFinal.username,
        sourceUrl: canonicalArticleUrl(
          fromFinal.articleId,
          fromFinal.username,
        ),
      },
    };
  }

  const hrefMatch =
    /https?:\/\/(?:www\.)?(?:mobile\.)?(?:x\.com|twitter\.com)\/[^\s"'<>]+/i.exec(
      response.text,
    );
  if (hrefMatch?.[0]) {
    const nested = parseTwitterTarget(hrefMatch[0]);
    if (nested?.kind === "status") {
      return {
        ok: true,
        target: {
          kind: "status",
          statusId: nested.statusId,
          username: nested.username,
          sourceUrl: canonicalStatusUrl(nested.statusId, nested.username),
        },
      };
    }
    if (nested?.kind === "article") {
      return {
        ok: true,
        target: {
          kind: "article",
          articleId: nested.articleId,
          username: nested.username,
          sourceUrl: canonicalArticleUrl(nested.articleId, nested.username),
        },
      };
    }
  }

  return {
    ok: false,
    result: {
      kind: "empty",
      hint: looksLikeLoginWall(response.text) ? "login_wall" : "invalid_url",
    },
  };
}

async function extractStatusFromSyndication(
  client: TwitterHttpClient,
  statusId: string,
  sourceUrl: string,
): Promise<LayerResult> {
  const response = await client.getText(
    syndicationTweetResultUrl(statusId),
    syndicationGetHeaders(),
  );
  const statusKind = classifyHttpStatus(response.status);
  if (statusKind === "rate_limited") {
    return {
      kind: "fail",
      code: "rate_limited",
      message: "Twitter syndication rate limited the tweet-result request",
    };
  }
  if (statusKind === "not_found") {
    return {
      kind: "fail",
      code: "not_found",
      message: "Syndication returned 404 for status",
    };
  }
  if (statusKind !== "ok") {
    return {
      kind: "empty",
      hint:
        statusKind === "private_or_unavailable"
          ? looksLikeLoginWall(response.text)
            ? "login_wall"
            : "private_or_unavailable"
          : looksLikeLoginWall(response.text)
            ? "login_wall"
            : undefined,
    };
  }

  if (!response.text.trim() || response.text.trim() === "{}") {
    return { kind: "empty", hint: "not_found" };
  }

  if (looksLikeLoginWall(response.text) && !response.text.trim().startsWith("{")) {
    return { kind: "empty", hint: "login_wall" };
  }

  const json = parseJsonObject(response.text);
  if (!json) {
    return {
      kind: "empty",
      hint: looksLikeLoginWall(response.text) ? "login_wall" : "not_found",
    };
  }

  const parsed = parseStatusFromSyndication(json, statusId, sourceUrl);
  if (parsed) {
    return { kind: "success", value: parsed };
  }

  // Status text was only a short link / empty: follow embedded X Article share.
  const article = articleTargetFromStatusSyndication(json);
  if (article) {
    return {
      kind: "follow_article",
      articleId: article.articleId,
      username: article.username,
      sourceUrl: article.sourceUrl,
      statusId,
    };
  }

  return { kind: "empty", hint: "not_found" };
}

async function extractArticleFromGraphqlByTweetId(
  client: TwitterHttpClient,
  getGuestToken: GuestTokenProvider,
  statusId: string,
  articleId: string,
  username: string | null,
  sourceUrl: string,
): Promise<LayerResult> {
  const gql = await fetchArticleByTweetIdGraphql(client, getGuestToken, statusId);
  if (!gql.ok) {
    if (gql.kind === "rate_limited") {
      return {
        kind: "fail",
        code: "rate_limited",
        message: "X guest GraphQL rate limited ArticleByTweetId",
      };
    }
    return {
      kind: "empty",
      hint: gql.kind === "not_found" ? "not_found" : undefined,
    };
  }

  const parsed = parseArticleFromGraphqlTweetResult(
    gql.json,
    articleId,
    username,
    sourceUrl,
  );
  if (parsed.kind === "success") {
    return { kind: "success", value: parsed.value };
  }
  if (parsed.kind === "unavailable") {
    return { kind: "empty", hint: parsed.reason };
  }
  return { kind: "empty", hint: "not_found" };
}

/**
 * Fetch full article body for a known wrapping `statusId`:
 * 1. Guest GraphQL `ArticleByTweetId` (first-party X endpoint)
 * 2. FixupX / fxtwitter JSON fallback
 */
async function extractArticleByStatusId(
  client: TwitterHttpClient,
  getGuestToken: GuestTokenProvider,
  input: {
    statusId: string;
    articleId: string;
    username: string | null;
    sourceUrl: string;
  },
): Promise<LayerResult> {
  const gqlResult = await extractArticleFromGraphqlByTweetId(
    client,
    getGuestToken,
    input.statusId,
    input.articleId,
    input.username,
    input.sourceUrl,
  );
  if (gqlResult.kind === "success") {
    return gqlResult;
  }
  if (gqlResult.kind === "fail" && gqlResult.code === "rate_limited") {
    return gqlResult;
  }

  const fxResult = await extractArticleFromFxTwitter(
    client,
    input.statusId,
    input.username,
    input.articleId,
    input.sourceUrl,
  );
  if (fxResult.kind === "success") {
    return fxResult;
  }
  if (fxResult.kind === "fail" && fxResult.code === "rate_limited") {
    return fxResult;
  }

  if (gqlResult.kind === "empty" && gqlResult.hint) {
    return gqlResult;
  }
  return fxResult;
}

/**
 * FixupX / fxtwitter embeds the full Article DraftJS tree for status shares.
 * Direct x.com article HTML is often an anti-bot shell for plain HTTP clients.
 */
async function extractArticleFromFxTwitter(
  client: TwitterHttpClient,
  statusId: string,
  username: string | null,
  articleId: string,
  sourceUrl: string,
): Promise<LayerResult> {
  const urls = [
    username
      ? `https://api.fxtwitter.com/${encodeURIComponent(username)}/status/${statusId}`
      : null,
    `https://api.fxtwitter.com/status/${statusId}`,
  ].filter((url): url is string => url !== null);

  let lastHint: TwitterFetchErrorCode | undefined;
  for (const url of urls) {
    const response = await client.getText(url, jsonGetHeaders());
    const statusKind = classifyHttpStatus(response.status);
    if (statusKind === "rate_limited") {
      return {
        kind: "fail",
        code: "rate_limited",
        message: "fxtwitter rate limited the status article request",
      };
    }
    if (statusKind === "not_found") {
      lastHint = "not_found";
      continue;
    }
    if (statusKind !== "ok") {
      lastHint =
        statusKind === "private_or_unavailable"
          ? "private_or_unavailable"
          : undefined;
      continue;
    }
    const json = parseJsonObject(response.text);
    if (!json) {
      lastHint = "not_found";
      continue;
    }
    const parsed = parseArticleFromFxTwitterJson(
      json,
      articleId,
      username,
      sourceUrl,
    );
    if (parsed) {
      return { kind: "success", value: parsed };
    }
    lastHint = "not_found";
  }

  return { kind: "empty", hint: lastHint ?? "not_found" };
}

async function extractStatusFromPage(
  client: TwitterHttpClient,
  statusId: string,
  username: string | null,
  sourceUrl: string,
): Promise<LayerResult> {
  const pageUrl = canonicalStatusUrl(statusId, username);
  const response = await client.getText(pageUrl);
  const statusKind = classifyHttpStatus(response.status);
  if (statusKind === "rate_limited") {
    return {
      kind: "fail",
      code: "rate_limited",
      message: "Twitter rate limited the status page request",
    };
  }
  if (statusKind === "not_found") {
    return {
      kind: "fail",
      code: "not_found",
      message: "Status page returned 404",
    };
  }
  if (statusKind !== "ok") {
    return {
      kind: "empty",
      hint:
        statusKind === "private_or_unavailable"
          ? looksLikeLoginWall(response.text)
            ? "login_wall"
            : "private_or_unavailable"
          : looksLikeLoginWall(response.text)
            ? "login_wall"
            : undefined,
    };
  }

  // Logged-out x.com HTML is almost always the SPA login shell. Do not report
  // login_wall here — that poisoned pickFinalFailure when syndication 404'd.
  if (looksLikeLoginWall(response.text)) {
    return { kind: "empty" };
  }

  // Secondary layer: embedded syndication-like JSON in page (fixture / rare embeds).
  const embedded =
    /<script[^>]+id=["']collector-twitter-status["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      response.text,
    );
  if (embedded?.[1]) {
    const json = parseJsonObject(embedded[1].trim());
    if (json) {
      const parsed = parseStatusFromSyndication(json, statusId, sourceUrl);
      if (parsed) {
        return { kind: "success", value: parsed };
      }
    }
  }

  return { kind: "empty", hint: "not_found" };
}

async function extractArticleFromPage(
  client: TwitterHttpClient,
  articleId: string,
  username: string | null,
  sourceUrl: string,
): Promise<LayerResult> {
  const response = await client.getText(sourceUrl);
  const statusKind = classifyHttpStatus(response.status);
  if (statusKind === "rate_limited") {
    return {
      kind: "fail",
      code: "rate_limited",
      message: "Twitter rate limited the article page request",
    };
  }
  if (statusKind === "not_found") {
    return {
      kind: "fail",
      code: "not_found",
      message: "Article page returned 404",
    };
  }
  if (statusKind !== "ok") {
    return {
      kind: "empty",
      hint:
        statusKind === "private_or_unavailable"
          ? looksLikeLoginWall(response.text)
            ? "login_wall"
            : "private_or_unavailable"
          : looksLikeLoginWall(response.text)
            ? "login_wall"
            : undefined,
    };
  }

  // X Article SSR often includes login chrome next to real og/article content.
  // Parse first; only treat as login_wall when nothing usable is present.
  const parsed = parseArticleFromHtml(
    response.text,
    articleId,
    username,
    sourceUrl,
  );
  if (parsed) {
    return { kind: "success", value: parsed };
  }
  if (
    looksLikeLoginRedirectUrl(response.finalUrl) ||
    looksLikeLoginWall(response.text)
  ) {
    return { kind: "empty", hint: "login_wall" };
  }
  return { kind: "empty", hint: "not_found" };
}

const ERROR_PRIORITY: TwitterFetchErrorCode[] = [
  "rate_limited",
  "login_wall",
  "not_found",
  "private_or_unavailable",
  "invalid_url",
];

function pickFinalFailure(
  failures: Array<{ code: TwitterFetchErrorCode; message: string }>,
): TwitterFetchResult {
  if (failures.length === 0) {
    return {
      ok: false,
      code: "not_found",
      message: "All Twitter extraction layers returned no usable content",
    };
  }

  for (const code of ERROR_PRIORITY) {
    for (let i = failures.length - 1; i >= 0; i -= 1) {
      const entry = failures[i];
      if (entry && entry.code === code) {
        return { ok: false, code: entry.code, message: entry.message };
      }
    }
  }

  return {
    ok: false,
    code: failures[failures.length - 1]!.code,
    message: failures[failures.length - 1]!.message,
  };
}

/**
 * Fetch Twitter/X status or article metadata via logged-out multi-layer strategy.
 */
export async function fetchTwitterContent(
  urlOrId: string,
  options: FetchTwitterContentOptions = {},
): Promise<TwitterFetchResult> {
  const target = parseTwitterFetchTarget(urlOrId);
  if (!target) {
    return {
      ok: false,
      code: "invalid_url",
      message: `Not a supported Twitter/X status, article, or t.co URL: ${urlOrId}`,
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error(
      "fetchTwitterContent: fetchImpl is required (no global fetch available)",
    );
  }

  const client = createTwitterHttpClient({ fetchImpl });
  const getGuestToken = createGuestTokenProvider(client);
  const loadCookieSession = options.fetchImpl
    ? options.loadCookieSessionImpl
    : (options.loadCookieSessionImpl ??
      (() => loadTwitterCookieSession({ cookiesBrowser: options.cookiesBrowser })));

  let resolved:
    | {
        kind: "status";
        statusId: string;
        username: string | null;
        sourceUrl: string;
      }
    | {
        kind: "article";
        articleId: string;
        username: string | null;
        sourceUrl: string;
      };

  if (target.kind === "tco") {
    const short = await resolveTco(client, target.code);
    if (!short.ok) {
      if (short.result.kind === "fail") {
        return {
          ok: false,
          code: short.result.code,
          message: short.result.message,
        };
      }
      return {
        ok: false,
        code: short.result.hint ?? "invalid_url",
        message: `t.co resolve failed (${short.result.hint ?? "invalid_url"})`,
      };
    }
    resolved = short.target;
  } else if (target.kind === "status") {
    resolved = {
      kind: "status",
      statusId: target.statusId,
      username: target.username,
      sourceUrl: target.sourceUrl,
    };
  } else {
    resolved = {
      kind: "article",
      articleId: target.articleId,
      username: target.username,
      sourceUrl: target.sourceUrl,
    };
  }

  const layers: Array<() => Promise<LayerResult>> = [];
  if (resolved.kind === "status") {
    const statusId = resolved.statusId;
    const username = resolved.username;
    const sourceUrl = resolved.sourceUrl;
    layers.push(() =>
      extractStatusFromSyndication(client, statusId, sourceUrl),
    );
    layers.push(() =>
      extractStatusFromPage(client, statusId, username, sourceUrl),
    );
  } else {
    const articleId = resolved.articleId;
    const username = resolved.username;
    const sourceUrl = resolved.sourceUrl;
    layers.push(async () => {
      if (/^\d+$/.test(articleId)) {
        const directByTweetId = await extractArticleByStatusId(
          client,
          getGuestToken,
          {
            statusId: articleId,
            articleId,
            username,
            sourceUrl,
          },
        );
        if (directByTweetId.kind === "success") {
          return directByTweetId;
        }
        if (
          directByTweetId.kind === "fail" &&
          directByTweetId.code === "rate_limited"
        ) {
          return directByTweetId;
        }

        const mapped = await resolveArticleEntityToTweet(
          client,
          getGuestToken,
          articleId,
          loadCookieSession,
        );
        if (mapped.ok) {
          const mappedResult = await extractArticleByStatusId(
            client,
            getGuestToken,
            {
              statusId: mapped.value.statusId,
              articleId,
              username: mapped.value.username ?? username,
              sourceUrl,
            },
          );
          if (mappedResult.kind === "success") {
            return mappedResult;
          }
          if (
            mappedResult.kind === "fail" &&
            mappedResult.code === "rate_limited"
          ) {
            return mappedResult;
          }
        } else if (mapped.code === "rate_limited") {
          return {
            kind: "fail",
            code: mapped.code,
            message: mapped.message,
          };
        }

        const htmlFallback = await extractArticleFromPage(
          client,
          articleId,
          username,
          sourceUrl,
        );
        if (htmlFallback.kind === "success" || htmlFallback.kind === "fail") {
          return htmlFallback;
        }
        if (!mapped.ok) {
          return {
            kind: "empty",
            hint: mapped.code,
          };
        }
        return htmlFallback;
      }

      return extractArticleFromPage(client, articleId, username, sourceUrl);
    });
  }

  const failures: Array<{ code: TwitterFetchErrorCode; message: string }> =
    [];

  const applyLayerResult = (result: LayerResult): TwitterFetchResult | null => {
    if (result.kind === "success") {
      return { ok: true, value: result.value };
    }
    if (result.kind === "fail") {
      if (result.code === "rate_limited") {
        return { ok: false, code: result.code, message: result.message };
      }
      failures.push({ code: result.code, message: result.message });
      return null;
    }
    if (result.kind === "empty" && result.hint) {
      failures.push({
        code: result.hint,
        message: `Layer yielded no content (${result.hint})`,
      });
    }
    return null;
  };

  for (const run of layers) {
    const result = await run();
    if (result.kind === "follow_article") {
      // First-party guest GraphQL + FixupX first; x.com HTML is fallback only.
      const bodyResult = await extractArticleByStatusId(client, getGuestToken, {
        statusId: result.statusId,
        articleId: result.articleId,
        username: result.username,
        sourceUrl: result.sourceUrl,
      });
      if (bodyResult.kind === "success") {
        return { ok: true, value: bodyResult.value };
      }
      if (bodyResult.kind === "fail" && bodyResult.code === "rate_limited") {
        return { ok: false, code: bodyResult.code, message: bodyResult.message };
      }
      const articleResult = await extractArticleFromPage(
        client,
        result.articleId,
        result.username,
        result.sourceUrl,
      );
      const pageEarly = applyLayerResult(articleResult);
      if (pageEarly) {
        return pageEarly;
      }
      const bodyEarly = applyLayerResult(bodyResult);
      if (bodyEarly) {
        return bodyEarly;
      }
      continue;
    }
    const early = applyLayerResult(result);
    if (early) {
      return early;
    }
  }

  return pickFinalFailure(failures);
}
