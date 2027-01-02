import { execFileSync } from "node:child_process";
import { detectAppLocaleFromTag, type AppLocale } from "@collector/shared";

function readMacPreferredLanguages(): string {
  return execFileSync(
    "/usr/bin/defaults",
    ["read", "-g", "AppleLanguages"],
    { encoding: "utf8", timeout: 5_000 },
  );
}

export function detectSystemLocale(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  readMacLanguages: () => string = readMacPreferredLanguages,
): AppLocale {
  // Apps launched from Finder/Dock get no LANG, so Node reports en-US.
  if (platform === "darwin") {
    const output = readMacLanguages();
    const first = /"?([A-Za-z][\w-]*)"?\s*[,)]/.exec(output)?.[1];
    if (first === undefined) {
      throw new Error(`Cannot parse macOS AppleLanguages: ${output}`);
    }
    return detectAppLocaleFromTag(first);
  }
  return detectAppLocaleFromTag(
    env.LC_ALL ||
      env.LC_MESSAGES ||
      env.LANG ||
      Intl.DateTimeFormat().resolvedOptions().locale,
  );
}
