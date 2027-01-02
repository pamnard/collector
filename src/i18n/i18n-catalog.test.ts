import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectAppLocaleFromTag,
  en,
  formatLocaleDate,
  formatLocaleDateTime,
  ru,
  translate,
} from "@collector/shared";

function collectLeafEntries(
  obj: Record<string, unknown>,
  prefix = "",
): Array<[string, string | ((...args: unknown[]) => string)]> {
  const out: Array<[string, string | ((...args: unknown[]) => string)]> = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string" || typeof value === "function") {
      out.push([path, value as string | ((...args: unknown[]) => string)]);
    } else if (value && typeof value === "object") {
      out.push(...collectLeafEntries(value as Record<string, unknown>, path));
    }
  }
  return out;
}

function walkNonTestSourceFiles(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "target" ||
      entry.name === ".git"
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkNonTestSourceFiles(full, exts));
      continue;
    }
    if (
      exts.some((ext) => entry.name.endsWith(ext)) &&
      !entry.name.includes(".test.")
    ) {
      out.push(full);
    }
  }
  return out;
}

describe("i18n catalogs & repo hygiene (#496)", () => {
  it("en and ru catalogs have identical keys, types, and non-empty strings", () => {
    const enEntries = collectLeafEntries(en as unknown as Record<string, unknown>);
    const ruEntries = collectLeafEntries(ru as unknown as Record<string, unknown>);

    const enMap = new Map(enEntries);
    const ruMap = new Map(ruEntries);

    expect([...enMap.keys()].sort()).toEqual([...ruMap.keys()].sort());

    const sampleParams = {
      name: "MyVault",
      env: "dev" as const,
      version: "1.2.3",
      botUsername: "collector_bot",
      label: "Jan 2, 2027, 14:30",
      count: 5,
      title: "Note",
      leaf: "Folder",
      path: "Inbox/Folder",
      filename: "clip.mp4",
      alt: "Cover",
      message: "boom",
      processed: 3,
      total: 10,
      ready: 2,
      jobType: "generateCover",
      kind: "photo",
      messageId: 42,
      mediaGroupId: "grp1",
      shown: 5,
      upto: 50,
      page: 2,
    };

    for (const [key, enVal] of enEntries) {
      const ruVal = ruMap.get(key);
      expect(typeof ruVal, `Type mismatch at ${key}`).toBe(typeof enVal);

      if (typeof enVal === "string") {
        expect(enVal.trim().length, `Empty en string at ${key}`).toBeGreaterThan(0);
        expect((ruVal as string).trim().length, `Empty ru string at ${key}`).toBeGreaterThan(0);
      } else {
        const enRendered = enVal(sampleParams);
        const ruRendered = (ruVal as (p: unknown) => string)(sampleParams);
        expect(enRendered.trim().length, `Empty en template at ${key}`).toBeGreaterThan(0);
        expect(ruRendered.trim().length, `Empty ru template at ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("pluralizes items correctly across ru and en", () => {
    expect(translate("en", "pluralExamples.items", { count: 1 })).toBe("1 item");
    expect(translate("en", "pluralExamples.items", { count: 2 })).toBe("2 items");
    expect(translate("ru", "pluralExamples.items", { count: 1 })).toBe("1 элемент");
    expect(translate("ru", "pluralExamples.items", { count: 2 })).toBe("2 элемента");
    expect(translate("ru", "pluralExamples.items", { count: 5 })).toBe("5 элементов");
    expect(translate("ru", "pluralExamples.items", { count: 21 })).toBe("21 элемент");
  });

  it("detects system locale with en default", () => {
    expect(detectAppLocaleFromTag("ru")).toBe("ru");
    expect(detectAppLocaleFromTag("ru-RU")).toBe("ru");
    expect(detectAppLocaleFromTag("ru_RU.UTF-8")).toBe("ru");
    expect(detectAppLocaleFromTag("en-US")).toBe("en");
    expect(detectAppLocaleFromTag("de-DE")).toBe("en");
    expect(detectAppLocaleFromTag("")).toBe("en");
    expect(detectAppLocaleFromTag(undefined)).toBe("en");
  });

  it("formats dates according to locale", () => {
    const iso = "2027-01-02T11:30:00Z";
    expect(formatLocaleDate(iso, "ru")).toBe("02.01.2027");
    expect(formatLocaleDate(iso, "en")).toBe("Jan 2, 2027");
    expect(formatLocaleDate("not-a-date", "en")).toBe("—");
    expect(formatLocaleDateTime(iso, "en")).toContain("Jan 2, 2027");
  });

  it("contains zero Cyrillic in non-test code outside locales/ru.ts", () => {
    const repoRoot = join(import.meta.dirname, "../..");
    const files = [
      ...walkNonTestSourceFiles(join(repoRoot, "src"), [".ts", ".tsx"]),
      ...walkNonTestSourceFiles(join(repoRoot, "packages"), [".ts", ".tsx"]),
      ...walkNonTestSourceFiles(join(repoRoot, "scripts"), [".mjs", ".js", ".ts"]),
    ];

    const cyrillicRe = /[А-Яа-яЁё]/;
    const offenders: string[] = [];

    for (const file of files) {
      const rel = relative(repoRoot, file).replace(/\\/g, "/");
      if (rel === "packages/shared/src/i18n/locales/ru.ts") {
        continue;
      }
      const content = readFileSync(file, "utf8");
      if (rel === "packages/shared/src/i18n/locales/en.ts") {
        // Only the native language autonym "Русский" is allowed in en.ts.
        const scrubbed = content.replace('ru: "Русский"', "");
        if (cyrillicRe.test(scrubbed)) {
          offenders.push(rel);
        }
        continue;
      }
      if (cyrillicRe.test(content)) {
        offenders.push(rel);
      }
    }

    expect(offenders).toEqual([]);
  });
});
