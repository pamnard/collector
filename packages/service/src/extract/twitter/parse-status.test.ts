import { describe, expect, it } from "vitest";
import {
  articleTargetFromStatusSyndication,
  parseStatusFromSyndication,
  stripTrailingMediaShortLinks,
} from "./parse-status.js";

describe("stripTrailingMediaShortLinks (#954)", () => {
  it("removes t.co / pic media short links from tweet text", () => {
    expect(
      stripTrailingMediaShortLinks(
        "hello world https://t.co/qQFTES4fjo",
      ),
    ).toBe("hello world");
    expect(
      stripTrailingMediaShortLinks(
        "see pic https://pic.twitter.com/AbCd https://t.co/x",
      ),
    ).toBe("see pic");
  });
});

describe("parseStatusFromSyndication (#954)", () => {
  it("decodes HTML entities and strips media short links", () => {
    const parsed = parseStatusFromSyndication(
      {
        id_str: "20",
        text: "implement &lt;SPEC&gt; please https://t.co/qQFTES4fjo",
        user: { screen_name: "jack" },
        photos: [
          { url: "https://pbs.twimg.com/media/fixture-status.jpg" },
        ],
      },
      "20",
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.text).toBe("implement <SPEC> please");
    expect(parsed!.text).not.toContain("t.co");
    expect(parsed!.media).toHaveLength(1);
  });

  it("ignores entities.media t.co URLs and keeps pbs CDN", () => {
    const parsed = parseStatusFromSyndication(
      {
        id_str: "20",
        text: "hi https://t.co/qQFTES4fjo",
        user: { screen_name: "jack" },
        photos: [
          { url: "https://pbs.twimg.com/media/HInbJHobUAMaPDB.jpg" },
        ],
        entities: {
          media: [
            {
              url: "https://t.co/qQFTES4fjo",
              display_url: "pic.x.com/qQFTES4fjo",
            },
          ],
        },
      },
      "20",
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.media).toEqual([
      {
        kind: "image",
        url: "https://pbs.twimg.com/media/HInbJHobUAMaPDB.jpg",
      },
    ]);
  });

  it("picks highest-bitrate mp4 from root.video and may also push video.url", () => {
    const parsed = parseStatusFromSyndication(
      {
        id_str: "21",
        text: "clip",
        user: { screen_name: "jack" },
        video: {
          variants: [
            {
              content_type: "video/mp4",
              src: "https://video.twimg.com/ext_tw_video/low.mp4",
              bitrate: 256000,
            },
            {
              content_type: "video/mp4",
              src: "https://video.twimg.com/ext_tw_video/high.mp4",
              bitrate: 2176000,
            },
            {
              content_type: "application/x-mpegURL",
              src: "https://video.twimg.com/ext_tw_video/stream.m3u8",
            },
          ],
          url: "https://video.twimg.com/ext_tw_video/poster-url.mp4",
        },
      },
      "21",
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.media).toEqual([
      {
        kind: "video",
        url: "https://video.twimg.com/ext_tw_video/high.mp4",
      },
      {
        kind: "video",
        url: "https://video.twimg.com/ext_tw_video/poster-url.mp4",
      },
    ]);
  });

  it("collects mediaDetails video variants and skips animated_gif entities.media", () => {
    const parsed = parseStatusFromSyndication(
      {
        id_str: "22",
        text: "gif and clip",
        user: { screen_name: "jack" },
        entities: {
          media: [
            {
              type: "animated_gif",
              media_url_https: "https://pbs.twimg.com/tweet_video_thumb/x.jpg",
            },
          ],
        },
        mediaDetails: [
          {
            type: "animated_gif",
            video_info: {
              variants: [
                {
                  content_type: "video/mp4",
                  url: "https://video.twimg.com/tweet_video/low.mp4",
                  bitrate: 0,
                },
                {
                  content_type: "video/mp4",
                  url: "https://video.twimg.com/tweet_video/high.mp4",
                  bitrate: 832000,
                },
              ],
            },
          },
          {
            type: "photo",
            media_url_https: "https://pbs.twimg.com/media/still.jpg",
          },
        ],
      },
      "22",
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.media).toEqual([
      {
        kind: "video",
        url: "https://video.twimg.com/tweet_video/high.mp4",
      },
      {
        kind: "image",
        url: "https://pbs.twimg.com/media/still.jpg",
      },
    ]);
  });

  it("returns null for article-share status whose text is only t.co", () => {
    const parsed = parseStatusFromSyndication(
      {
        id_str: "2116857257245987236",
        text: "https://t.co/gwwIHtyCRQ",
        user: { screen_name: "DeepSeekHarness" },
        article: { rest_id: "2116829218935857152" },
        entities: {
          urls: [
            {
              expanded_url:
                "https://x.com/i/article/2116829218935857152",
            },
          ],
        },
      },
      "2116857257245987236",
    );
    expect(parsed).toBeNull();
  });
});

describe("articleTargetFromStatusSyndication (#954)", () => {
  it("prefers article.rest_id and matching expanded /i/article URL", () => {
    expect(
      articleTargetFromStatusSyndication({
        text: "https://t.co/gwwIHtyCRQ",
        user: { screen_name: "DeepSeekHarness" },
        article: { rest_id: "2116829218935857152" },
        entities: {
          urls: [
            {
              expanded_url:
                "https://x.com/i/article/2116829218935857152",
            },
          ],
        },
      }),
    ).toEqual({
      articleId: "2116829218935857152",
      username: "DeepSeekHarness",
      sourceUrl: "https://x.com/i/article/2116829218935857152",
    });
  });

  it("falls back to entities.urls expanded article URL", () => {
    expect(
      articleTargetFromStatusSyndication({
        text: "https://t.co/gwwIHtyCRQ",
        user: { screen_name: "writer" },
        entities: {
          urls: [
            {
              expanded_url: "https://example.com/not-twitter",
            },
            {
              expanded_url: "https://x.com/writer/article/ArtId01",
            },
          ],
        },
      }),
    ).toEqual({
      articleId: "ArtId01",
      username: "writer",
      sourceUrl: "https://x.com/writer/article/ArtId01",
    });
  });

  it("returns null when no article target is present", () => {
    expect(
      articleTargetFromStatusSyndication({
        text: "hello",
        user: { screen_name: "jack" },
      }),
    ).toBeNull();
  });
});

