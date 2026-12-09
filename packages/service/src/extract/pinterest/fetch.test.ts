import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fetchPinterestPin } from "./fetch.js";
import { parsePinterestTarget } from "./url.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function textResponse(
  body: string,
  init: { status?: number; url?: string; headers?: Record<string, string> } = {},
): Response {
  const response = new Response(body, {
    status: init.status ?? 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      ...init.headers,
    },
  });
  if (init.url) {
    Object.defineProperty(response, "url", { value: init.url });
  }
  return response;
}

function jsonResponse(
  body: unknown,
  init: { status?: number } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json" },
  });
}

describe("parsePinterestTarget (#34)", () => {
  it("parses pin URLs, bare ids, and pin.it", () => {
    expect(parsePinterestTarget("https://www.pinterest.com/pin/111222333444/")).toEqual({
      kind: "pin",
      pinId: "111222333444",
      sourceUrl: "https://www.pinterest.com/pin/111222333444/",
    });
    expect(parsePinterestTarget("111222333444")).toEqual({
      kind: "pin",
      pinId: "111222333444",
      sourceUrl: "https://www.pinterest.com/pin/111222333444/",
    });
    expect(parsePinterestTarget("https://pin.it/1uTuGaTJV")).toEqual({
      kind: "pinit",
      code: "1uTuGaTJV",
      sourceUrl: "https://pin.it/1uTuGaTJV",
    });
  });

  it("rejects boards and non-Pinterest", () => {
    expect(parsePinterestTarget("https://www.pinterest.com/user/board/")).toBeNull();
    expect(parsePinterestTarget("https://example.com/pin/111/")).toBeNull();
  });
});

describe("fetchPinterestPin (#34)", () => {
  it("returns invalid_url for unsupported input", async () => {
    const result = await fetchPinterestPin("https://example.com/x", {
      fetchImpl: async () => {
        throw new Error("fetch must not be called for invalid_url");
      },
    });
    expect(result).toEqual({
      ok: false,
      code: "invalid_url",
      message: expect.stringContaining("Not a supported Pinterest"),
    });
  });

  it("fetches a single image pin from HTML __PWS_DATA__", async () => {
    const html = readFixture("single-image-pin.html");
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/pin/111222333444/")) {
        return textResponse(html);
      }
      throw new Error(`unexpected URL in single-image test: ${url}`);
    };

    const result = await fetchPinterestPin(
      "https://www.pinterest.com/pin/111222333444/",
      { fetchImpl },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success");
    }
    expect(result.value).toEqual({
      sourceUrl: "https://www.pinterest.com/pin/111222333444/",
      pinId: "111222333444",
      authorUsername: "fixture_user",
      title: "Morning ride",
      description: "Morning ride\n#bike",
      media: [
        {
          kind: "image",
          url: "https://cdn.pinterest.fixture/single.jpg",
        },
      ],
    });
  });

  it("fetches a pin from embedded v3GetPinQueryv2 when __PWS_DATA__ has no pins", async () => {
    const html = readFixture("graphql-pin-html.html");
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/pin/222333444555/") && !url.includes("PinResource")) {
        return textResponse(html);
      }
      throw new Error(`unexpected URL in graphql-html test: ${url}`);
    };

    const result = await fetchPinterestPin(
      "https://www.pinterest.com/pin/222333444555/",
      { fetchImpl },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success");
    }
    expect(result.value).toEqual({
      sourceUrl: "https://www.pinterest.com/pin/222333444555/",
      pinId: "222333444555",
      authorUsername: "graphql_user",
      title: "GraphQL morning ride",
      description: "GraphQL caption for the ride",
      media: [
        {
          kind: "image",
          url: "https://cdn.pinterest.fixture/graphql-orig.jpg",
        },
      ],
    });
  });

  it("resolves pin.it then loads graphql HTML pin page", async () => {
    const html = readFixture("graphql-pin-html.html");
    const redirect = readFixture("pinit-redirect.html").replaceAll(
      "111222333444",
      "222333444555",
    );
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url === "https://pin.it/AbCdEf12") {
        return textResponse(redirect, {
          url: "https://www.pinterest.com/pin/222333444555/",
        });
      }
      if (url.includes("/pin/222333444555/") && !url.includes("PinResource")) {
        return textResponse(html);
      }
      throw new Error(`unexpected URL in pin.it graphql test: ${url}`);
    };

    const result = await fetchPinterestPin("https://pin.it/AbCdEf12", {
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success");
    }
    expect(result.value.pinId).toBe("222333444555");
    expect(result.value.media).toEqual([
      {
        kind: "image",
        url: "https://cdn.pinterest.fixture/graphql-orig.jpg",
      },
    ]);
  });

  it("returns no_media when HTML is empty and PinResource is 403 lockdown", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/pin/777888999000/") && !url.includes("PinResource")) {
        return textResponse("<html><body>empty shell</body></html>");
      }
      if (url.includes("PinResource") && url.includes("777888999000")) {
        return textResponse("Forbidden", { status: 403 });
      }
      throw new Error(`unexpected URL in lockdown-403 test: ${url}`);
    };

    const result = await fetchPinterestPin("777888999000", { fetchImpl });
    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error("expected failure");
    }
    expect(result.code).toBe("no_media");
  });

  it("falls back to PinResource when HTML has no media", async () => {
    const resource = JSON.parse(readFixture("pin-resource-video.json"));
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/pin/555666777888/") && !url.includes("PinResource")) {
        return textResponse("<html><body>empty shell</body></html>");
      }
      if (url.includes("PinResource") && url.includes("555666777888")) {
        return jsonResponse(resource);
      }
      throw new Error(`unexpected URL in pin-resource test: ${url}`);
    };

    const result = await fetchPinterestPin("555666777888", { fetchImpl });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success");
    }
    expect(result.value.pinId).toBe("555666777888");
    expect(result.value.media).toEqual([
      {
        kind: "video",
        url: "https://cdn.pinterest.fixture/carousel.mp4",
      },
    ]);
  });

  it("resolves pin.it then loads the pin page", async () => {
    const html = readFixture("single-image-pin.html");
    const redirect = readFixture("pinit-redirect.html");
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url === "https://pin.it/AbCdEf12") {
        return textResponse(redirect, {
          url: "https://www.pinterest.com/pin/111222333444/",
        });
      }
      if (url.includes("/pin/111222333444/")) {
        return textResponse(html);
      }
      throw new Error(`unexpected URL in pin.it test: ${url}`);
    };

    const result = await fetchPinterestPin("https://pin.it/AbCdEf12", {
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success");
    }
    expect(result.value.pinId).toBe("111222333444");
  });

  it("returns login_wall when layers only yield auth chrome", async () => {
    const wall = readFixture("login-wall.html");
    const fetchImpl: typeof fetch = async () => textResponse(wall, { status: 403 });

    const result = await fetchPinterestPin(
      "https://www.pinterest.com/pin/999999999999/",
      { fetchImpl },
    );
    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error("expected failure");
    }
    expect(["login_wall", "private_or_unavailable"]).toContain(result.code);
  });

  it("fetches 2026 __PWS_INITIAL_PROPS__ pin when __PWS_DATA__ has no props", async () => {
    const pwsData = {
      adsAPIDomain: "https://api.pinterest.com",
      appVersion: "20032c7",
      renderMode: "DEFAULT",
    };
    const initialProps = {
      initialReduxState: {
        pins: {
          "424605071146468183": {
            id: "424605071146468183",
            title: "Modern SSR Pin",
            closeup_unified_description: "Direct __PWS_INITIAL_PROPS__ shell",
            pinner: { username: "modern_pinner" },
            images: {
              "60x60": {
                width: 60,
                height: 60,
                url: "https://i.pinimg.com/60x60/bc/5b/36/thumb.jpg",
              },
              orig: {
                width: 1200,
                height: 1600,
                url: "https://i.pinimg.com/originals/bc/5b/36/full.jpg",
              },
            },
            videos: null,
            story_pin_data: null,
          },
        },
      },
    };
    const html = `<!doctype html><html><body>
      <script id="__PWS_DATA__" type="application/json">${JSON.stringify(pwsData)}</script>
      <script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(initialProps)}</script>
    </body></html>`;

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/pin/424605071146468183/") && !url.includes("PinResource")) {
        return textResponse(html);
      }
      throw new Error(`unexpected URL in __PWS_INITIAL_PROPS__ test: ${url}`);
    };

    const result = await fetchPinterestPin(
      "https://www.pinterest.com/pin/424605071146468183/",
      { fetchImpl },
    );
    expect(result).toEqual({
      ok: true,
      value: {
        sourceUrl: "https://www.pinterest.com/pin/424605071146468183/",
        pinId: "424605071146468183",
        authorUsername: "modern_pinner",
        title: "Modern SSR Pin",
        description: "Direct __PWS_INITIAL_PROPS__ shell",
        media: [
          {
            kind: "image",
            url: "https://i.pinimg.com/originals/bc/5b/36/full.jpg",
          },
        ],
      },
    });
  });

  it("extracts story_pin_data MP4 video over HLS m3u8 in __PWS_INITIAL_PROPS__", async () => {
    const initialProps = {
      initialReduxState: {
        pins: {
          "777888999000": {
            id: "777888999000",
            title: "Story Video Pin",
            pinner: { username: "story_creator" },
            images: {
              orig: {
                width: 720,
                height: 1280,
                url: "https://i.pinimg.com/originals/poster.jpg",
              },
            },
            videos: null,
            story_pin_data: {
              pages: [
                {
                  blocks: [
                    {
                      video: {
                        video_list: {
                          V_HLSV4: {
                            width: 1080,
                            url: "https://v1.pinimg.com/videos/iht/hls/stream.m3u8",
                          },
                          V_720P: {
                            width: 720,
                            url: "https://v1.pinimg.com/videos/mc/720p/clip.mp4",
                          },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    };
    const html = `<html><body><script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(initialProps)}</script></body></html>`;
    const result = await fetchPinterestPin("777888999000", {
      fetchImpl: async () => textResponse(html),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success");
    }
    expect(result.value.media).toEqual([
      {
        kind: "video",
        url: "https://v1.pinimg.com/videos/mc/720p/clip.mp4",
      },
    ]);
  });

  it("returns not_found when HTTP 200 SSR shell carries PinResource 404 error", async () => {
    const initialProps = {
      initialReduxState: {
        pins: {},
        resources: {
          PinResource: {
            '[["field_set_key","unauth_react_main_pin"],["id","2282832581478184"]]':
              {
                fetching: false,
                error: { httpStatus: 404, message: "Pin not found." },
                data: null,
              },
          },
        },
      },
    };
    const html = `<html><body><script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(initialProps)}</script></body></html>`;
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("PinResource")) {
        return textResponse("Invalid Resource Request", { status: 403 });
      }
      return textResponse(html, { status: 200 });
    };

    const result = await fetchPinterestPin("2282832581478184", { fetchImpl });
    expect(result).toEqual({
      ok: false,
      code: "not_found",
      message: expect.stringContaining("404"),
    });
  });

  it("returns not_found when Relay v3GetPinQueryv2 carries __typename PinNotFound", async () => {
    const html = `<html><body><script>window.__RELAY("pin", {"data":{"v3GetPinQueryv2":{"__typename":"PinNotFound","__isError":"PinNotFound","entityId":"2282832581478184"}}});</script></body></html>`;
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("PinResource")) {
        return textResponse("Invalid Resource Request", { status: 403 });
      }
      return textResponse(html, { status: 200 });
    };

    const result = await fetchPinterestPin("2282832581478184", { fetchImpl });
    expect(result).toEqual({
      ok: false,
      code: "not_found",
      message: expect.stringContaining("404"),
    });
  });

  it("ignores PinNotFound for a different pin id in the same HTML", async () => {
    const html = `<html><body><script>window.__RELAY("pin", {"data":{"v3GetPinQueryv2":{"__typename":"PinNotFound","__isError":"PinNotFound","entityId":"111"}}});</script></body></html>`;
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("PinResource")) {
        return jsonResponse({
          resource_response: {
            data: {
              id: "777888999000",
              title: "From PinResource",
              images: {
                orig: {
                  url: "https://i.pinimg.com/originals/from-resource.jpg",
                },
              },
            },
          },
        });
      }
      return textResponse(html, { status: 200 });
    };

    const result = await fetchPinterestPin("777888999000", { fetchImpl });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success via PinResource");
    }
    expect(result.value.media).toEqual([
      {
        kind: "image",
        url: "https://i.pinimg.com/originals/from-resource.jpg",
      },
    ]);
  });

  it("extracts storyPinData MP4 from v3GetPinQueryv2 GraphQL fallback", async () => {
    const relay = {
      data: {
        v3GetPinQueryv2: {
          data: {
            entityId: "777888999000",
            title: "GraphQL Story Video",
            images: {
              originals: {
                url: "https://i.pinimg.com/originals/poster.jpg",
              },
            },
            storyPinData: {
              pages: [
                {
                  blocks: [
                    {
                      video: {
                        video_list: {
                          V_720P: {
                            width: 720,
                            url: "https://v1.pinimg.com/videos/mc/720p/gql.mp4",
                          },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    };
    const html = `<html><body><script>window.__RELAY("pin", ${JSON.stringify(relay)});</script></body></html>`;
    const result = await fetchPinterestPin("777888999000", {
      fetchImpl: async () => textResponse(html),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected success");
    }
    expect(result.value.media).toEqual([
      {
        kind: "video",
        url: "https://v1.pinimg.com/videos/mc/720p/gql.mp4",
      },
    ]);
  });
});
