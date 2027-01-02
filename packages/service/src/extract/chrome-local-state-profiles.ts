/**
 * Shared Chrome / Chromium profile discovery for cookie extract paths.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type ChromeCookieBrowserKind = "chrome" | "chromium";

export function listChromeCookieBrowserUserDataDirs(): Array<{
  browser: ChromeCookieBrowserKind;
  userDataDir: string;
}> {
  const home = homedir();
  if (process.platform === "linux") {
    return [
      { browser: "chrome", userDataDir: join(home, ".config", "google-chrome") },
      { browser: "chromium", userDataDir: join(home, ".config", "chromium") },
    ];
  }
  if (process.platform === "darwin") {
    return [
      {
        browser: "chrome",
        userDataDir: join(
          home,
          "Library",
          "Application Support",
          "Google",
          "Chrome",
        ),
      },
      {
        browser: "chromium",
        userDataDir: join(
          home,
          "Library",
          "Application Support",
          "Chromium",
        ),
      },
    ];
  }
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA?.trim();
    if (!local) {
      return [];
    }
    return [
      {
        browser: "chrome",
        userDataDir: join(local, "Google", "Chrome", "User Data"),
      },
      {
        browser: "chromium",
        userDataDir: join(local, "Chromium", "User Data"),
      },
    ];
  }
  return [];
}

/** Pure parse of Chrome Local State → preferred profile directory name. */
export function preferredProfileFromLocalState(parsed: unknown): string | null {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Chrome Local State root is not an object");
  }
  const profile = (parsed as Record<string, unknown>).profile;
  if (profile === null || typeof profile !== "object" || Array.isArray(profile)) {
    return null;
  }
  const record = profile as Record<string, unknown>;
  const lastActive = record.last_active_profiles;
  if (Array.isArray(lastActive)) {
    for (const entry of lastActive) {
      if (typeof entry === "string" && entry.trim().length > 0) {
        return entry.trim();
      }
    }
  }
  const lastUsed = record.last_used;
  if (typeof lastUsed === "string" && lastUsed.trim().length > 0) {
    return lastUsed.trim();
  }
  return null;
}

export function readPreferredProfileFromUserDataDir(
  userDataDir: string,
): string | null {
  const localStatePath = join(userDataDir, "Local State");
  if (!existsSync(localStatePath)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(localStatePath, "utf8"));
  } catch {
    // Unreadable or corrupt Local State JSON — callers still scan sibling profiles.
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  return preferredProfileFromLocalState(parsed);
}

/** Return the existing Cookies SQLite DB path for a Chrome/Chromium profile. */
export function resolveChromeProfileCookiesDbPath(
  userDataDir: string,
  profileName: string,
): string | null {
  const networkCookies = join(userDataDir, profileName, "Network", "Cookies");
  if (existsSync(networkCookies)) {
    return networkCookies;
  }
  const legacyCookies = join(userDataDir, profileName, "Cookies");
  if (existsSync(legacyCookies)) {
    return legacyCookies;
  }
  return null;
}

/**
 * Parse a yt-dlp `--cookies-from-browser` spec (`chrome:Profile 1`, `chromium`,
 * `chrome+gnomekeyring:Default`) into a Chrome/Chromium browser kind + profile.
 */
export function parseCookiesBrowserSpec(
  spec: string,
  userDataDirs = listChromeCookieBrowserUserDataDirs(),
): { browser: ChromeCookieBrowserKind; profile: string } | null {
  const trimmed = spec.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const colonIdx = trimmed.indexOf(":");
  const rawBrowser =
    colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
  const rawProfile =
    colonIdx === -1 ? "" : trimmed.slice(colonIdx + 1).trim();

  const browserBase = (rawBrowser.split("+")[0] ?? "").trim().toLowerCase();
  if (browserBase !== "chrome" && browserBase !== "chromium") {
    return null;
  }
  const browser: ChromeCookieBrowserKind = browserBase;

  if (rawProfile.length > 0) {
    return { browser, profile: rawProfile };
  }

  const dir = userDataDirs.find((entry) => entry.browser === browser)?.userDataDir;
  const preferred = dir ? readPreferredProfileFromUserDataDir(dir) : null;
  return {
    browser,
    profile: preferred ?? "Default",
  };
}

function profileHasCookiesDb(userDataDir: string, profileName: string): boolean {
  return resolveChromeProfileCookiesDbPath(userDataDir, profileName) !== null;
}

/**
 * Preferred profile first, then Default / Profile N dirs that contain a Cookies DB.
 */
export function listChromeProfilesWithCookies(userDataDir: string): string[] {
  if (!existsSync(userDataDir)) {
    return [];
  }
  const preferred = readPreferredProfileFromUserDataDir(userDataDir);
  const ordered: string[] = [];
  const seen = new Set<string>();

  const push = (name: string | null) => {
    if (name === null || name.trim().length === 0 || seen.has(name)) {
      return;
    }
    if (!profileHasCookiesDb(userDataDir, name)) {
      return;
    }
    seen.add(name);
    ordered.push(name);
  };

  push(preferred);
  push("Default");

  for (const entry of readdirSync(userDataDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    if (entry.name === "Default" || /^Profile \d+$/i.test(entry.name)) {
      push(entry.name);
    }
  }

  return ordered;
}