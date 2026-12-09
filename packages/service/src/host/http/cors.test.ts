import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";
import {
  corsHeadersForRequest,
  isLocalBrowserOrigin,
} from "./cors.js";

describe("isLocalBrowserOrigin", () => {
  it("accepts localhost, 127.0.0.1, and tauri.localhost", () => {
    expect(isLocalBrowserOrigin("http://localhost:1420")).toBe(true);
    expect(isLocalBrowserOrigin("tauri://localhost")).toBe(true);
    expect(isLocalBrowserOrigin("http://127.0.0.1:4455")).toBe(true);
    expect(isLocalBrowserOrigin("http://tauri.localhost")).toBe(true);
    expect(isLocalBrowserOrigin("https://tauri.localhost")).toBe(true);
  });

  it("rejects non-local and invalid origins", () => {
    expect(isLocalBrowserOrigin(undefined)).toBe(false);
    expect(isLocalBrowserOrigin("")).toBe(false);
    expect(isLocalBrowserOrigin("https://example.com")).toBe(false);
    expect(isLocalBrowserOrigin("not-a-url")).toBe(false);
  });
});

describe("corsHeadersForRequest", () => {
  function reqWithOrigin(origin: string | undefined): IncomingMessage {
    return {
      headers: origin === undefined ? {} : { origin },
    } as IncomingMessage;
  }

  it("reflects tauri.localhost Origin for Windows WebView2", () => {
    const headers = corsHeadersForRequest(
      reqWithOrigin("http://tauri.localhost"),
    );
    expect(headers["access-control-allow-origin"]).toBe(
      "http://tauri.localhost",
    );
    expect(headers["access-control-allow-methods"]).toContain("POST");
    expect(headers["access-control-max-age"]).toBe("86400");
  });

  it("returns empty headers for foreign Origin", () => {
    expect(corsHeadersForRequest(reqWithOrigin("https://evil.example"))).toEqual(
      {},
    );
  });
});
