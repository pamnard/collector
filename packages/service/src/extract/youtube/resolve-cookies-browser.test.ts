import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveYoutubeCookiesBrowser } from "./resolve-cookies-browser.js";

describe("resolveYoutubeCookiesBrowser (#317)", () => {
  const previous = process.env.COLLECTOR_YT_COOKIES_BROWSER;
  const dirs: string[] = [];

  afterEach(() => {
    if (previous === undefined) {
      delete process.env.COLLECTOR_YT_COOKIES_BROWSER;
    } else {
      process.env.COLLECTOR_YT_COOKIES_BROWSER = previous;
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("honors COLLECTOR_YT_COOKIES_BROWSER override", () => {
    process.env.COLLECTOR_YT_COOKIES_BROWSER = "firefox:default";
    expect(resolveYoutubeCookiesBrowser()).toBe("firefox:default");
  });

  it("falls back to Default with Cookies when Local State is missing or stale", () => {
    delete process.env.COLLECTOR_YT_COOKIES_BROWSER;
    const userDataDir = mkdtempSync(join(tmpdir(), "collector-yt-cookies-"));
    dirs.push(userDataDir);
    writeFileSync(
      join(userDataDir, "Local State"),
      JSON.stringify({ profile: { last_active_profiles: ["Profile 9"] } }),
    );
    mkdirSync(join(userDataDir, "Profile 9"), { recursive: true });
    mkdirSync(join(userDataDir, "Default"), { recursive: true });
    writeFileSync(join(userDataDir, "Default", "Cookies"), "");

    expect(
      resolveYoutubeCookiesBrowser([{ browser: "chrome", userDataDir }]),
    ).toBe("chrome:Default");
  });
});
