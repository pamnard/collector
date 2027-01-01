/**
 * Syndication tweet-result token (#954, #1014) — same formula as X embed / react-tweet.
 */

export const SYNDICATION_EMBED_ORIGIN = "https://platform.twitter.com";

/** Feature flags required by tweet-result (same set as vercel/react-tweet). */
export const SYNDICATION_TWEET_FEATURES = [
  "tfw_timeline_list:",
  "tfw_follower_count_sunset:true",
  "tfw_tweet_edit_backend:on",
  "tfw_refsrc_session:on",
  "tfw_fosnr_soft_interventions_enabled:on",
  "tfw_show_birdwatch_pivots_enabled:on",
  "tfw_show_business_verified_badge:on",
  "tfw_duplicate_scribes_to_settings:on",
  "tfw_use_profile_image_shape_enabled:on",
  "tfw_show_blue_verified_badge:on",
  "tfw_legacy_timeline_sunset:true",
  "tfw_show_gov_verified_badge:on",
  "tfw_show_business_affiliate_badge:on",
  "tfw_tweet_edit_frontend:on",
].join(";");

export function syndicationTweetToken(statusId: string): string {
  if (!/^\d+$/.test(statusId)) {
    throw new Error(
      `syndicationTweetToken: status id must be numeric, got ${statusId}`,
    );
  }
  return ((Number(statusId) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, "");
}

/**
 * Deterministic per-id query params required by cdn.syndication.twimg.com/tweet-result.
 */
export function syndicationTweetSignatureParams(
  statusId: string,
): Record<string, string> {
  if (!/^\d+$/.test(statusId)) {
    throw new Error(
      `syndicationTweetSignatureParams: status id must be numeric, got ${statusId}`,
    );
  }
  let seed = 9;
  for (const ch of statusId) {
    seed = Math.imul(seed ^ ch.charCodeAt(0), 9 ** 9);
  }
  seed ^= seed >>> 9;
  const rand = () => {
    let h = (seed += 0x6d2b79f5);
    h = Math.imul(h ^ (h >>> 15), h | 1);
    h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
    return ((h ^ (h >>> 14)) >>> 0) / 2 ** 32;
  };
  const byte = () => Math.floor(rand() * 256);
  const range = (lo: number, hi: number) =>
    Number(((byte() * (hi - lo)) / 255 + lo).toFixed(2));

  const params: Record<string, string> = {};
  for (let i = 0; i < range(4, 10); i += 1) {
    const name = rand().toString(36).slice(2, 8);
    const digits =
      String(Number(statusId) * byte())
        .slice(-range(7, 15))
        .split("e")[0] || "-1";
    const reversed = [...digits].reverse().join("").replace(/0/g, "");
    params[name] = (Number(reversed) * Math.PI).toString(36).replace(".", "8");
  }
  return params;
}

export function syndicationTweetResultUrl(statusId: string): string {
  const url = new URL("https://cdn.syndication.twimg.com/tweet-result");
  url.searchParams.set("id", statusId);
  url.searchParams.set("lang", "en");
  url.searchParams.set("features", SYNDICATION_TWEET_FEATURES);
  url.searchParams.set("token", syndicationTweetToken(statusId));
  for (const [name, value] of Object.entries(
    syndicationTweetSignatureParams(statusId),
  )) {
    url.searchParams.set(name, value);
  }
  return url.toString();
}
