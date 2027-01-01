import { describe, expect, it } from "vitest";
import {
  syndicationTweetResultUrl,
  syndicationTweetSignatureParams,
  syndicationTweetToken,
} from "./syndication-token.js";

describe("syndicationTweetToken (#954, #1014)", () => {
  it("matches the embed formula for a known id", () => {
    // ((20 / 1e15) * Math.PI).toString(36) with zeros/dots stripped
    expect(syndicationTweetToken("20")).toBe(
      ((20 / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, ""),
    );
  });

  it("rejects non-numeric ids", () => {
    expect(() => syndicationTweetToken("abc")).toThrow(/numeric/);
    expect(() => syndicationTweetSignatureParams("abc")).toThrow(/numeric/);
  });

  it("builds tweet-result URL with id, token, lang, features, and deterministic signature params", () => {
    const url = new URL(syndicationTweetResultUrl("20"));
    const url2 = new URL(syndicationTweetResultUrl("20"));
    expect(url.toString()).toBe(url2.toString());
    expect(url.origin + url.pathname).toBe(
      "https://cdn.syndication.twimg.com/tweet-result",
    );
    expect(url.searchParams.get("id")).toBe("20");
    expect(url.searchParams.get("token")).toBe(syndicationTweetToken("20"));
    expect(url.searchParams.get("lang")).toBe("en");
    expect(url.searchParams.get("features")).toContain(
      "tfw_tweet_edit_backend:on",
    );
    const sigEntries = Object.entries(syndicationTweetSignatureParams("20"));
    expect(sigEntries.length).toBeGreaterThanOrEqual(4);
    for (const [k, v] of sigEntries) {
      expect(url.searchParams.get(k)).toBe(v);
    }
  });

  it("stays deterministic for long snowflake ids (Number precision, react-tweet parity)", () => {
    const longId = "1840916898869567611";
    expect(Number(longId) > Number.MAX_SAFE_INTEGER).toBe(true);
    expect(syndicationTweetToken(longId)).toBe(
      ((Number(longId) / 1e15) * Math.PI)
        .toString(36)
        .replace(/(0+|\.)/g, ""),
    );
    expect(syndicationTweetToken(longId)).toBe(syndicationTweetToken(longId));
  });
});
