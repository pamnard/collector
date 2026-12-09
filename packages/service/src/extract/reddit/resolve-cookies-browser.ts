/**
 * Pick browser cookies for Reddit HTTP extract (#955).
 *
 * Auto-detect returns an ordered candidate list (preferred profile first,
 * then other profiles under the same browser) so the cookie loader can pick
 * the profile that actually has a Reddit login (`reddit_session`).
 *
 * COLLECTOR_REDDIT_COOKIES_BROWSER overrides auto-detect (e.g. `chrome:Default`).
 */

import {
  listChromeCookieBrowserUserDataDirs,
  listChromeProfilesWithCookies,
} from "../chrome-local-state-profiles.js";

/**
 * Ordered yt-dlp `--cookies-from-browser` candidates, e.g. `chrome:Default`.
 * Empty = no usable Chrome/Chromium profile.
 */
export function listRedditCookiesBrowserCandidates(): string[] {
  const fromEnv = process.env.COLLECTOR_REDDIT_COOKIES_BROWSER?.trim();
  if (fromEnv) {
    return [fromEnv];
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const candidate of listChromeCookieBrowserUserDataDirs()) {
    const profiles = listChromeProfilesWithCookies(candidate.userDataDir);
    for (const profile of profiles) {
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
