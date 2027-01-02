/**
 * Load Chrome/Chromium `x.com` cookies via bundled yt-dlp (#1014).
 * Used ONLY as fallback when resolving `/i/article/{articleEntityId}` -> `statusId`
 * after anonymous guest GraphQL returns 404. Never log cookie values.
 */

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { processEnvForBrowserCookieAccess } from "../browser-cookie-process-env.js";
import { tryLinuxChromeCookieFallbackFromExecError } from "../linux-chrome-cookies-fallback.js";
import {
  listChromeCookieBrowserUserDataDirs,
  listChromeProfilesWithCookies,
} from "../chrome-local-state-profiles.js";
import { resolveYtdlpBinary } from "../youtube/resolve-ytdlp.js";
import type { LoadTwitterCookieSessionResult } from "./types.js";

const defaultExecFile = promisify(execFile);

export type TwitterCookieExecFile = (
  file: string,
  args: readonly string[],
  options: {
    maxBuffer?: number;
    timeout?: number;
    env?: NodeJS.ProcessEnv;
  },
) => Promise<{ stdout: string; stderr: string }>;

export type LoadTwitterCookieSessionOptions = {
  cookiesBrowser?: string | null;
  ytdlpBinary?: string | null;
  execFileImpl?: TwitterCookieExecFile;
  platform?: NodeJS.Platform;
  exportLinuxCookiesTextImpl?: (
    cookiesBrowser: string,
  ) => Promise<{ ok: true; netscapeText: string } | { ok: false; message: string }>;
};

const TWITTER_COOKIE_DOMAINS = ["x.com", "twitter.com"];

export function listTwitterCookiesBrowserCandidates(): string[] {
  const fromEnv = process.env.COLLECTOR_TWITTER_COOKIES_BROWSER?.trim();
  if (fromEnv) {
    return [fromEnv];
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const candidate of listChromeCookieBrowserUserDataDirs()) {
    for (const profile of listChromeProfilesWithCookies(candidate.userDataDir)) {
      const key = `${candidate.browser}:${profile}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

/**
 * Parse Netscape cookie dump for `x.com`/`twitter.com` and require `auth_token` + `ct0`.
 */
export function twitterCookieSessionFromNetscape(
  netscapeText: string,
): { cookieHeader: string; ct0: string } | null {
  const values = new Map<string, string>();

  for (const line of netscapeText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (trimmed.startsWith("#") && !trimmed.startsWith("#HttpOnly_")) {
      continue;
    }
    const raw = trimmed.startsWith("#HttpOnly_")
      ? trimmed.slice("#HttpOnly_".length)
      : trimmed;
    if (raw.startsWith("#")) {
      continue;
    }
    const cols = raw.split("\t");
    if (cols.length < 7) {
      continue;
    }
    const host = cols[0]!.trim().toLowerCase().replace(/^\./, "");
    const matches = TWITTER_COOKIE_DOMAINS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    );
    if (!matches) {
      continue;
    }
    const name = cols[5]!;
    const value = cols[6]!;
    if (!name || value === undefined || values.has(name)) {
      continue;
    }
    values.set(name, value);
  }

  const authToken = values.get("auth_token")?.trim() ?? "";
  const ct0 = values.get("ct0")?.trim() ?? "";
  if (!authToken || !ct0) {
    return null;
  }

  const cookieHeader = [...values.entries()]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return { cookieHeader, ct0 };
}

async function dumpTwitterSessionForBrowser(input: {
  ytdlp: string;
  cookiesBrowser: string;
  runExec: TwitterCookieExecFile;
  platform?: NodeJS.Platform;
  exportLinuxCookiesText?: (
    cookiesBrowser: string,
  ) => Promise<{ ok: true; netscapeText: string } | { ok: false; message: string }>;
}): Promise<LoadTwitterCookieSessionResult> {
  const workDir = mkdtempSync(join(tmpdir(), "collector-twitter-cookies-"));
  const cookieFile = join(workDir, "cookies.txt");

  try {
    let fallbackNetscape: string | null = null;
    try {
      await input.runExec(
        input.ytdlp,
        [
          "--cookies-from-browser",
          input.cookiesBrowser,
          "--cookies",
          cookieFile,
          "--skip-download",
          "--no-warnings",
          "https://x.com/",
        ],
        {
          maxBuffer: 16 * 1024 * 1024,
          timeout: 60_000,
          env: processEnvForBrowserCookieAccess(),
        },
      );
    } catch (error) {
      if (!existsSync(cookieFile) || statSync(cookieFile).size === 0) {
        const attempt = await tryLinuxChromeCookieFallbackFromExecError({
          error,
          cookiesBrowser: input.cookiesBrowser,
          platform: input.platform,
          exportLinuxCookiesText: input.exportLinuxCookiesText,
        });
        if (attempt.matched) {
          if (attempt.ok) {
            fallbackNetscape = attempt.netscapeText;
          } else {
            return {
              ok: false,
              code: "cookies_unavailable",
              message: `Failed to dump X cookies from browser (${attempt.message})`,
            };
          }
        } else {
          return {
            ok: false,
            code: "cookies_unavailable",
            message: "Failed to dump X cookies from browser",
          };
        }
      }
    }

    if (
      fallbackNetscape === null &&
      (!existsSync(cookieFile) || statSync(cookieFile).size === 0)
    ) {
      return {
        ok: false,
        code: "cookies_unavailable",
        message: "yt-dlp did not write a browser cookie dump for X",
      };
    }

    const netscape = fallbackNetscape ?? readFileSync(cookieFile, "utf8");
    const session = twitterCookieSessionFromNetscape(netscape);
    if (!session) {
      return {
        ok: false,
        code: "cookies_unavailable",
        message:
          "Browser profile has no logged-in X session (auth_token + ct0 missing)",
      };
    }
    return { ok: true, session };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export async function loadTwitterCookieSession(
  options: LoadTwitterCookieSessionOptions = {},
): Promise<LoadTwitterCookieSessionResult> {
  const candidates =
    options.cookiesBrowser === undefined
      ? listTwitterCookiesBrowserCandidates()
      : options.cookiesBrowser === null ||
          options.cookiesBrowser.trim().length === 0
        ? []
        : [options.cookiesBrowser.trim()];

  if (candidates.length === 0) {
    return {
      ok: false,
      code: "cookies_unavailable",
      message:
        "No Chrome/Chromium profile available for X article lookup",
    };
  }

  const ytdlp =
    options.ytdlpBinary === undefined
      ? resolveYtdlpBinary()
      : options.ytdlpBinary;
  if (ytdlp === null || ytdlp.trim().length === 0) {
    return {
      ok: false,
      code: "cookies_unavailable",
      message: "yt-dlp binary not found for X cookie lookup",
    };
  }

  const runExec = options.execFileImpl ?? defaultExecFile;
  let lastError: string | null = null;
  for (const cookiesBrowser of candidates) {
    const res = await dumpTwitterSessionForBrowser({
      ytdlp,
      cookiesBrowser,
      runExec,
      platform: options.platform,
      exportLinuxCookiesText: options.exportLinuxCookiesTextImpl,
    });
    if (res.ok) {
      return res;
    }
    lastError = res.message;
  }

  return {
    ok: false,
    code: "cookies_unavailable",
    message:
      lastError ??
      "No Chrome/Chromium profile had an X session (auth_token + ct0)",
  };
}
