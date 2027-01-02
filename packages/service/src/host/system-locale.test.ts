import { describe, expect, it } from "vitest";
import { detectSystemLocale } from "./system-locale.js";

describe("detectSystemLocale", () => {
  it("uses the first macOS preferred language without LANG", () => {
    const plist = '(\n    "ru-RU",\n    "en-US"\n)\n';
    expect(detectSystemLocale("darwin", {}, () => plist)).toBe("ru");
    expect(detectSystemLocale("darwin", {}, () => "(\n    en\n)\n")).toBe("en");
  });

  it("fails on unreadable macOS output", () => {
    expect(() => detectSystemLocale("darwin", {}, () => "(\n)\n")).toThrow(
      /AppleLanguages/,
    );
  });

  it("prefers LC_ALL over LANG elsewhere", () => {
    expect(
      detectSystemLocale("linux", { LC_ALL: "en_US.UTF-8", LANG: "ru_RU.UTF-8" }),
    ).toBe("en");
    expect(detectSystemLocale("linux", { LANG: "ru_RU.UTF-8" })).toBe("ru");
  });
});
