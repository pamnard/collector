import { createCipheriv, pbkdf2Sync } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { parseCookiesBrowserSpec } from "./chrome-local-state-profiles.js";
import {
  decryptChromeCookiesDbToNetscape,
  exportLinuxChromeCookiesNetscapeText,
  isLinuxKeyringYtdlpFailure,
  writeLinuxChromeCookiesNetscapeFile,
} from "./linux-chrome-cookies-fallback.js";

function encryptChromeCookieValue(input: {
  prefix: "v10" | "v11";
  password: string;
  plaintext: string;
  domainHashPrefix?: boolean;
}): Buffer {
  const key = pbkdf2Sync(input.password, "saltysalt", 1, 16, "sha1");
  const iv = Buffer.alloc(16, 0x20);
  const body = Buffer.from(input.plaintext, "utf8");
  const payload = input.domainHashPrefix
    ? Buffer.concat([Buffer.alloc(32, 0xab), body])
    : body;
  const cipher = createCipheriv("aes-128-cbc", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([Buffer.from(input.prefix, "ascii"), encrypted]);
}

function createSyntheticCookiesDb(
  dbPath: string,
  metaVersion: number,
  v11Password: string,
): void {
  const db = new Database(dbPath);
  try {
    db.exec(`
      CREATE TABLE meta (key TEXT NOT NULL UNIQUE PRIMARY KEY, value TEXT);
      CREATE TABLE cookies (
        creation_utc INTEGER NOT NULL,
        host_key TEXT NOT NULL,
        name TEXT NOT NULL,
        value TEXT NOT NULL,
        encrypted_value BLOB NOT NULL,
        path TEXT NOT NULL,
        expires_utc INTEGER NOT NULL,
        is_secure INTEGER NOT NULL,
        is_httponly INTEGER NOT NULL,
        has_expires INTEGER NOT NULL
      );
    `);
    db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run(
      "version",
      String(metaVersion),
    );
    const insert = db.prepare(
      "INSERT INTO cookies (creation_utc, host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, has_expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const domainHashPrefix = metaVersion >= 24;
    insert.run(
      1,
      ".youtube.com",
      "SAPISID",
      "",
      encryptChromeCookieValue({
        prefix: "v11",
        password: v11Password,
        plaintext: "secret_sapisid_value",
        domainHashPrefix,
      }),
      "/",
      13414500000000000,
      1,
      1,
      1,
    );
    insert.run(
      2,
      "www.reddit.com",
      "reddit_session",
      "",
      encryptChromeCookieValue({
        prefix: "v10",
        password: "peanuts",
        plaintext: "v10_session_tok",
        domainHashPrefix,
      }),
      "/",
      0,
      1,
      0,
      0,
    );
  } finally {
    db.close();
  }
}

describe("linux-chrome-cookies-fallback", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("detects Linux secretstorage ItemNotFoundException failures only on Linux", () => {
    expect(isLinuxKeyringYtdlpFailure("ERROR: Item does not exist!", "linux")).toBe(
      true,
    );
    expect(
      isLinuxKeyringYtdlpFailure(
        "secretstorage.exceptions.ItemNotFoundException: Item does not exist!",
        "linux",
      ),
    ).toBe(true);
    expect(isLinuxKeyringYtdlpFailure("ERROR: Item does not exist!", "darwin")).toBe(
      false,
    );
    expect(
      isLinuxKeyringYtdlpFailure("Sign in to confirm you're not a bot", "linux"),
    ).toBe(false);
  });

  it("parses yt-dlp cookies browser specs including keyring suffixes", () => {
    expect(parseCookiesBrowserSpec("chrome:Profile 1", [])).toEqual({
      browser: "chrome",
      profile: "Profile 1",
    });
    expect(parseCookiesBrowserSpec("chromium+gnomekeyring:Default", [])).toEqual({
      browser: "chromium",
      profile: "Default",
    });
    expect(parseCookiesBrowserSpec("chrome", [])).toEqual({
      browser: "chrome",
      profile: "Default",
    });
    expect(parseCookiesBrowserSpec("firefox:default", [])).toBeNull();
  });

  it("decrypts v10 and v11 cookies for both meta.version=20 and meta.version=24", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-cookie-test-"));
    dirs.push(dir);
    for (const metaVersion of [20, 24]) {
      const dbPath = join(dir, `Cookies-v${metaVersion}`);
      createSyntheticCookiesDb(dbPath, metaVersion, "super-secret-key");
      const result = decryptChromeCookiesDbToNetscape(
        dbPath,
        "super-secret-key",
      );
      expect(result.cookieCount).toBe(2);
      expect(result.netscapeText).toContain("# Netscape HTTP Cookie File");
      expect(result.netscapeText).toContain(
        "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t",
      );
      expect(result.netscapeText).toContain("\tSAPISID\tsecret_sapisid_value\n");
      expect(result.netscapeText).toContain(
        "www.reddit.com\tFALSE\t/\tTRUE\t0\treddit_session\tv10_session_tok\n",
      );
    }
  });

  it("exports cookies via libsecret python3 lookup and falls back to secret-tool", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-cookie-export-"));
    dirs.push(dir);
    const chromeDir = join(dir, "google-chrome");
    const profileDir = join(chromeDir, "Profile 1", "Network");
    mkdirSync(profileDir, { recursive: true });
    createSyntheticCookiesDb(join(profileDir, "Cookies"), 24, "dbus-secret-42");

    const outCookieFile = join(dir, "out-cookies.txt");
    const exportedText = await exportLinuxChromeCookiesNetscapeText(
      "chrome:Profile 1",
      {
        platform: "linux",
        userDataDirs: [{ browser: "chrome", userDataDir: chromeDir }],
        execFileImpl: async (bin) => {
          if (bin === "python3") {
            return { stdout: JSON.stringify("dbus-secret-42"), stderr: "" };
          }
          throw new Error(`Unexpected bin: ${bin}`);
        },
      },
    );
    expect(exportedText.ok).toBe(true);
    if (!exportedText.ok) {
      return;
    }
    expect(exportedText.cookieCount).toBe(2);
    expect(exportedText.netscapeText).toContain("SAPISID\tsecret_sapisid_value");

    const written = await writeLinuxChromeCookiesNetscapeFile(
      "chrome:Profile 1",
      outCookieFile,
      {
        platform: "linux",
        userDataDirs: [{ browser: "chrome", userDataDir: chromeDir }],
        execFileImpl: async (bin) => {
          if (bin === "python3") {
            throw new Error("python3 unavailable");
          }
          if (bin === "secret-tool") {
            return { stdout: "dbus-secret-42\n", stderr: "" };
          }
          throw new Error(`Unexpected bin: ${bin}`);
        },
      },
    );
    expect(written).toEqual({ ok: true, cookieCount: 2 });
    expect(existsSync(outCookieFile)).toBe(true);
    expect(readFileSync(outCookieFile, "utf8")).toContain(
      "SAPISID\tsecret_sapisid_value",
    );
  });

  it("returns explicit error when all libsecret backends fail", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-cookie-fail-"));
    dirs.push(dir);
    const chromeDir = join(dir, "google-chrome");
    mkdirSync(join(chromeDir, "Default"), { recursive: true });
    createSyntheticCookiesDb(join(chromeDir, "Default", "Cookies"), 24, "k");

    const res = await exportLinuxChromeCookiesNetscapeText("chrome:Default", {
      platform: "linux",
      userDataDirs: [{ browser: "chrome", userDataDir: chromeDir }],
      execFileImpl: async () => {
        throw new Error("not available");
      },
    });
    expect(res.ok).toBe(false);
    if (res.ok) {
      return;
    }
    expect(res.message).toContain("libsecret");
  });
});
