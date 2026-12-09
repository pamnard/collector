/**
 * Pick browser cookies for yt-dlp `--cookies-from-browser` (#317).
 * Prefer last_active_profiles[0] over last_used — the latter may lack YouTube login —
 * and fall back to Default / Profile N with an actual Cookies DB when Local State
 * is missing, corrupt, or points at a profile without Cookies.
 * COLLECTOR_YT_COOKIES_BROWSER overrides auto-detect (e.g. `chrome:Profile 3`).
 */

import {
  listChromeCookieBrowserUserDataDirs,
  listChromeProfilesWithCookies,
} from "../chrome-local-state-profiles.js";

/**
 * Browser argument for yt-dlp, e.g. `chrome:Profile 3`.
 * `null` = no usable Chrome/Chromium profile (extract must fail explicitly).
 */
export function resolveYoutubeCookiesBrowser(
  candidates = listChromeCookieBrowserUserDataDirs(),
): string | null {
  const fromEnv = process.env.COLLECTOR_YT_COOKIES_BROWSER?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  for (const candidate of candidates) {
    const profile = listChromeProfilesWithCookies(candidate.userDataDir)[0];
    if (!profile) {
      continue;
    }
    return `${candidate.browser}:${profile}`;
  }
  return null;
}
