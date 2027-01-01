import { describe, expect, it } from "vitest";
import { twitterCookieSessionFromNetscape } from "./load-cookie-session.js";

describe("twitterCookieSessionFromNetscape (#1014)", () => {
  it("extracts auth_token and ct0 for x.com / twitter.com", () => {
    const netscape = [
      "# Netscape HTTP Cookie File",
      "#HttpOnly_.x.com\tTRUE\t/\tTRUE\t1800000000\tauth_token\tsecret-auth",
      ".x.com\tTRUE\t/\tTRUE\t1800000000\tct0\tcsrf-token-123",
      ".example.com\tTRUE\t/\tTRUE\t1800000000\tother\tignored",
    ].join("\n");

    expect(twitterCookieSessionFromNetscape(netscape)).toEqual({
      cookieHeader: "auth_token=secret-auth; ct0=csrf-token-123",
      ct0: "csrf-token-123",
    });
  });

  it("returns null when auth_token or ct0 is missing", () => {
    const netscape = [
      ".x.com\tTRUE\t/\tTRUE\t1800000000\tguest_id\tv1%3A123",
      ".x.com\tTRUE\t/\tTRUE\t1800000000\tct0\tcsrf-token-123",
    ].join("\n");

    expect(twitterCookieSessionFromNetscape(netscape)).toBeNull();
  });
});
