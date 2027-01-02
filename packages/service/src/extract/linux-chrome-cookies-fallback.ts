/**
 * Linux Chrome/Chromium cookie fallback when `yt-dlp --cookies-from-browser`
 * fails with `secretstorage` `ItemNotFoundException: Item does not exist!`.
 *
 * `secretstorage` iterates every item in the GNOME Keyring `login` collection
 * (`get_all_items`), so a single dangling D-Bus object path breaks all browser
 * cookie extraction. Here we look up only the Chrome/Chromium Safe Storage item
 * via libsecret (`SearchItems` + `OpenSession` + `GetSecrets` on a single D-Bus
 * connection), copy the SQLite Cookies DB, decrypt `v10`/`v11` values with
 * `node:crypto`, and emit Netscape `cookies.txt`.
 */

import { execFile } from "node:child_process";
import { createDecipheriv, pbkdf2Sync } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import Database from "better-sqlite3";
import { processEnvForBrowserCookieAccess } from "./browser-cookie-process-env.js";
import {
  listChromeCookieBrowserUserDataDirs,
  parseCookiesBrowserSpec,
  resolveChromeProfileCookiesDbPath,
  type ChromeCookieBrowserKind,
} from "./chrome-local-state-profiles.js";

const promisifiedExecFile = promisify(execFile);

const CHROME_PBKDF2_SALT = "saltysalt";
const CHROME_PBKDF2_ITERATIONS = 1;
const CHROME_AES_KEY_LEN = 16;
const CHROME_AES_IV = Buffer.alloc(16, 0x20);
const CHROME_V10_PASSWORD = "peanuts";
/** Windows FILETIME epoch (1601-01-01) to Unix epoch (1970-01-01) in seconds. */
const FILETIME_TO_UNIX_SECONDS = 11_644_473_600;
/** Chromium 130+ (DB meta version >= 24) prepends 32-byte SHA-256(host_key). */
const CHROME_DOMAIN_HASH_PREFIX_LEN = 32;
const CHROME_DOMAIN_HASH_META_VERSION = 24;
const LIBSECRET_TIMEOUT_MS = 10_000;
const CHROME_LIBSECRET_SCHEMAS = [
  "chrome_libsecret_os_crypt_password_v2",
  "chrome_libsecret_os_crypt_password_v1",
] as const;

export type LinuxCookieExecFile = (
  file: string,
  args: readonly string[],
  options: {
    maxBuffer?: number;
    timeout?: number;
    encoding?: BufferEncoding;
    env?: NodeJS.ProcessEnv;
  },
) => Promise<{ stdout: string; stderr: string }>;

const defaultExec: LinuxCookieExecFile = (file, args, options) =>
  promisifiedExecFile(file, args, {
    ...options,
    env: options.env ?? processEnvForBrowserCookieAccess(),
  });

export type LinuxChromeCookiesFallbackDeps = {
  platform?: NodeJS.Platform;
  execFileImpl?: LinuxCookieExecFile;
  userDataDirs?: Array<{
    browser: ChromeCookieBrowserKind;
    userDataDir: string;
  }>;
};

export type LinuxChromeCookiesExportResult =
  | { ok: true; netscapeText: string; cookieCount: number }
  | { ok: false; message: string };

/**
 * Detect `yt-dlp` Linux `secretstorage` failure caused by a dangling item in
 * the D-Bus Secret Service collection (`ERROR: Item does not exist!`).
 */
export function isLinuxKeyringYtdlpFailure(
  text: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== "linux") {
    return false;
  }
  return (
    /Item does not exist!/i.test(text) ||
    /ItemNotFoundException/i.test(text) ||
    /\/org\/freedesktop\/secrets\/collection\//i.test(text)
  );
}

/** Combine `Error.message` and `stderr` from a failed `execFile` rejection. */
export function extractExecErrorBlob(error: unknown): string {
  const errMessage = error instanceof Error ? error.message : String(error);
  const errStderr =
    error !== null &&
    typeof error === "object" &&
    "stderr" in error &&
    typeof (error as { stderr: unknown }).stderr === "string"
      ? (error as { stderr: string }).stderr
      : "";
  return `${errMessage}\n${errStderr}`;
}

export type LinuxCookieFallbackAttempt =
  | { matched: false; errorBlob: string }
  | { matched: true; ok: true; netscapeText: string }
  | { matched: true; ok: false; message: string };

/**
 * Shared Linux keyring fallback for cookie-dump callers (Reddit, Twitter/X):
 * inspects an `execFile` error and, when it is a Linux `secretstorage` failure,
 * exports Netscape cookies directly via libsecret.
 */
export async function tryLinuxChromeCookieFallbackFromExecError(input: {
  error: unknown;
  cookiesBrowser: string;
  platform?: NodeJS.Platform;
  exportLinuxCookiesText?: (
    cookiesBrowser: string,
  ) => Promise<{ ok: true; netscapeText: string } | { ok: false; message: string }>;
}): Promise<LinuxCookieFallbackAttempt> {
  const errorBlob = extractExecErrorBlob(input.error);
  if (!isLinuxKeyringYtdlpFailure(errorBlob, input.platform)) {
    return { matched: false, errorBlob };
  }
  const exportFn =
    input.exportLinuxCookiesText ??
    ((browser: string) =>
      exportLinuxChromeCookiesNetscapeText(browser, {
        platform: input.platform,
      }));
  const exported = await exportFn(input.cookiesBrowser);
  if (!exported.ok) {
    return { matched: true, ok: false, message: exported.message };
  }
  return { matched: true, ok: true, netscapeText: exported.netscapeText };
}

/**
 * Export decrypted Chrome/Chromium cookies as Netscape `cookies.txt` text.
 */
export async function exportLinuxChromeCookiesNetscapeText(
  cookiesBrowser: string,
  deps: LinuxChromeCookiesFallbackDeps = {},
): Promise<LinuxChromeCookiesExportResult> {
  const platform = deps.platform ?? process.platform;
  if (platform !== "linux") {
    return {
      ok: false,
      message: "Linux Chrome cookies fallback is only supported on Linux",
    };
  }

  const userDataDirs =
    deps.userDataDirs ?? listChromeCookieBrowserUserDataDirs();
  const parsed = parseCookiesBrowserSpec(cookiesBrowser, userDataDirs);
  if (parsed === null) {
    return {
      ok: false,
      message: `Unsupported browser cookie target for Linux fallback: ${cookiesBrowser}`,
    };
  }

  const userDataDir = userDataDirs.find(
    (entry) => entry.browser === parsed.browser,
  )?.userDataDir;
  if (!userDataDir) {
    return {
      ok: false,
      message: `No user data directory for ${parsed.browser}`,
    };
  }

  const cookiesDbPath = resolveChromeProfileCookiesDbPath(
    userDataDir,
    parsed.profile,
  );
  if (cookiesDbPath === null) {
    return {
      ok: false,
      message: `Cookies database not found for ${parsed.browser}:${parsed.profile}`,
    };
  }

  const execImpl = deps.execFileImpl ?? defaultExec;
  const secretResult = await readChromeSafeStorageSecret(
    parsed.browser,
    execImpl,
  );
  if (!secretResult.ok) {
    return secretResult;
  }

  try {
    const { netscapeText, cookieCount } = decryptChromeCookiesDbToNetscape(
      cookiesDbPath,
      secretResult.password,
    );
    return { ok: true, netscapeText, cookieCount };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      message: `Failed to decrypt Chrome cookies DB: ${message}`,
    };
  }
}

/**
 * Export decrypted Chrome/Chromium cookies directly to `targetFilePath` (0o600).
 */
export async function writeLinuxChromeCookiesNetscapeFile(
  cookiesBrowser: string,
  targetFilePath: string,
  deps: LinuxChromeCookiesFallbackDeps = {},
): Promise<{ ok: true; cookieCount: number } | { ok: false; message: string }> {
  const exported = await exportLinuxChromeCookiesNetscapeText(
    cookiesBrowser,
    deps,
  );
  if (!exported.ok) {
    return exported;
  }
  writeFileSync(targetFilePath, exported.netscapeText, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    chmodSync(targetFilePath, 0o600);
  } catch {
    // Best-effort permission tightening.
  }
  return { ok: true, cookieCount: exported.cookieCount };
}

/**
 * Look up Chrome/Chromium Safe Storage password via libsecret on a single D-Bus
 * connection (Secret Service sessions are bound to the opening D-Bus connection).
 */
async function readChromeSafeStorageSecret(
  browser: ChromeCookieBrowserKind,
  execImpl: LinuxCookieExecFile,
): Promise<{ ok: true; password: string } | { ok: false; message: string }> {
  const pyScript = [
    "import gi, json, sys",
    "gi.require_version('Secret', '1')",
    "from gi.repository import Secret",
    `schemas = ${JSON.stringify([...CHROME_LIBSECRET_SCHEMAS])}`,
    "pw = None",
    "for name in schemas:",
    "  schema = Secret.Schema.new(name, Secret.SchemaFlags.NONE, {'application': Secret.SchemaAttributeType.STRING})",
    `  pw = Secret.password_lookup_sync(schema, {'application': ${JSON.stringify(browser)}}, None)`,
    "  if pw is not None:",
    "    break",
    "if pw is None:",
    "  schema = Secret.Schema.new('org.freedesktop.Secret.Generic', Secret.SchemaFlags.DONT_MATCH_NAME, {'application': Secret.SchemaAttributeType.STRING})",
    `  pw = Secret.password_lookup_sync(schema, {'application': ${JSON.stringify(browser)}}, None)`,
    "if pw is None:",
    "  sys.exit(2)",
    "sys.stdout.write(json.dumps(pw))",
  ].join("\n");

  const pyRes = await tryExecSecret(execImpl, "python3", ["-c", pyScript], true);
  if (pyRes !== null) {
    return { ok: true, password: pyRes };
  }

  for (const args of [
    [
      "lookup",
      "application",
      browser,
      "xdg:schema",
      CHROME_LIBSECRET_SCHEMAS[0],
    ],
    ["lookup", "application", browser],
  ]) {
    const secretToolRes = await tryExecSecret(
      execImpl,
      "secret-tool",
      args,
      false,
    );
    if (secretToolRes !== null) {
      return { ok: true, password: secretToolRes };
    }
  }

  const gjsScript = [
    "const Secret = imports.gi.Secret;",
    `const schemas = ${JSON.stringify([...CHROME_LIBSECRET_SCHEMAS])};`,
    "let pw = null;",
    "for (const name of schemas) {",
    "  const schema = Secret.Schema.new(name, Secret.SchemaFlags.NONE, { application: Secret.SchemaAttributeType.STRING });",
    `  pw = Secret.password_lookup_sync(schema, { application: ${JSON.stringify(browser)} }, null);`,
    "  if (pw !== null) break;",
    "}",
    "if (pw === null) {",
    "  const schema = Secret.Schema.new('org.freedesktop.Secret.Generic', Secret.SchemaFlags.DONT_MATCH_NAME, { application: Secret.SchemaAttributeType.STRING });",
    `  pw = Secret.password_lookup_sync(schema, { application: ${JSON.stringify(browser)} }, null);`,
    "}",
    "if (pw === null) { imports.system.exit(2); }",
    "print(JSON.stringify(pw));",
  ].join("\n");

  const gjsRes = await tryExecSecret(execImpl, "gjs", ["-c", gjsScript], true);
  if (gjsRes !== null) {
    return { ok: true, password: gjsRes };
  }

  return {
    ok: false,
    message: `No ${browser} Safe Storage secret found via Linux libsecret`,
  };
}

async function tryExecSecret(
  execImpl: LinuxCookieExecFile,
  bin: string,
  args: string[],
  jsonEncoded: boolean,
): Promise<string | null> {
  try {
    const res = await execImpl(bin, args, {
      maxBuffer: 1024 * 1024,
      timeout: LIBSECRET_TIMEOUT_MS,
      encoding: "utf8",
    });
    if (jsonEncoded) {
      const trimmed = res.stdout.trim();
      if (trimmed.length === 0) {
        return null;
      }
      const parsed: unknown = JSON.parse(trimmed);
      return typeof parsed === "string" && parsed.length > 0 ? parsed : null;
    }
    const raw = res.stdout.replace(/\r?\n$/, "");
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

type ChromeCookieRow = {
  host_key: string;
  name: string;
  value: string;
  encrypted_value: Buffer | null;
  path: string;
  expires_utc: number;
  is_secure: number;
  is_httponly: number;
  has_expires: number;
};

/**
 * Copy Chrome `Cookies` DB (plus WAL/SHM if present) to a temp dir,
 * decrypt rows using `v11KeyPassword` (or `peanuts` for `v10`), and format
 * Netscape `cookies.txt`.
 */
export function decryptChromeCookiesDbToNetscape(
  cookiesDbPath: string,
  v11KeyPassword: string,
): { netscapeText: string; cookieCount: number } {
  const workDir = mkdtempSync(join(tmpdir(), "collector-chrome-db-"));
  const tempDbPath = join(workDir, "Cookies");
  try {
    chmodSync(workDir, 0o700);
    copyFileSync(cookiesDbPath, tempDbPath);
    for (const suffix of ["-wal", "-shm"]) {
      const sidecar = `${cookiesDbPath}${suffix}`;
      if (existsSync(sidecar)) {
        try {
          copyFileSync(sidecar, `${tempDbPath}${suffix}`);
        } catch {
          // Best-effort WAL/SHM copy.
        }
      }
    }

    const db = new Database(tempDbPath, { readonly: true });
    try {
      const metaRow = db
        .prepare("SELECT value FROM meta WHERE key = ?")
        .get("version") as { value?: string | number } | undefined;
      const metaVersion = Number(metaRow?.value ?? 0);
      const stripDomainHash =
        Number.isFinite(metaVersion) &&
        metaVersion >= CHROME_DOMAIN_HASH_META_VERSION;

      const rows = db
        .prepare(
          "SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, has_expires FROM cookies",
        )
        .all() as ChromeCookieRow[];

      const v11Key = pbkdf2Sync(
        v11KeyPassword,
        CHROME_PBKDF2_SALT,
        CHROME_PBKDF2_ITERATIONS,
        CHROME_AES_KEY_LEN,
        "sha1",
      );
      const v10Key = pbkdf2Sync(
        CHROME_V10_PASSWORD,
        CHROME_PBKDF2_SALT,
        CHROME_PBKDF2_ITERATIONS,
        CHROME_AES_KEY_LEN,
        "sha1",
      );

      const lines = ["# Netscape HTTP Cookie File"];
      let cookieCount = 0;

      for (const row of rows) {
        const plainValue = decryptChromeCookieRowValue({
          value: row.value,
          encryptedValue: row.encrypted_value,
          v11Key,
          v10Key,
          stripDomainHash,
        });
        if (plainValue === null) {
          continue;
        }
        if (
          hasControlOrTab(row.host_key) ||
          hasControlOrTab(row.path) ||
          hasControlOrTab(row.name) ||
          hasControlOrTab(plainValue)
        ) {
          continue;
        }

        const includeSubdomains = row.host_key.startsWith(".")
          ? "TRUE"
          : "FALSE";
        const domainField =
          row.is_httponly !== 0 ? `#HttpOnly_${row.host_key}` : row.host_key;
        const secureField = row.is_secure !== 0 ? "TRUE" : "FALSE";
        const expiresUnix =
          row.has_expires !== 0 && row.expires_utc > 0
            ? Math.max(
                0,
                Math.floor(row.expires_utc / 1_000_000 - FILETIME_TO_UNIX_SECONDS),
              )
            : 0;

        lines.push(
          [
            domainField,
            includeSubdomains,
            row.path || "/",
            secureField,
            String(expiresUnix),
            row.name,
            plainValue,
          ].join("\t"),
        );
        cookieCount += 1;
      }

      return {
        netscapeText: `${lines.join("\n")}\n`,
        cookieCount,
      };
    } finally {
      db.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function decryptChromeCookieRowValue(input: {
  value: string;
  encryptedValue: Buffer | null;
  v11Key: Buffer;
  v10Key: Buffer;
  stripDomainHash: boolean;
}): string | null {
  const enc = input.encryptedValue;
  if (!enc || enc.length === 0) {
    return input.value ?? "";
  }
  const prefix = enc.subarray(0, 3).toString("ascii");
  if (prefix !== "v11" && prefix !== "v10") {
    return input.value && input.value.length > 0
      ? input.value
      : enc.toString("utf8");
  }

  const key = prefix === "v11" ? input.v11Key : input.v10Key;
  const ciphertext = enc.subarray(3);
  if (ciphertext.length === 0) {
    return "";
  }
  try {
    const decipher = createDecipheriv("aes-128-cbc", key, CHROME_AES_IV);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    const payload =
      input.stripDomainHash && decrypted.length >= CHROME_DOMAIN_HASH_PREFIX_LEN
        ? decrypted.subarray(CHROME_DOMAIN_HASH_PREFIX_LEN)
        : decrypted;
    return payload.toString("utf8");
  } catch {
    return null;
  }
}

function hasControlOrTab(value: string): boolean {
  return /[\r\n\t]/.test(value);
}
