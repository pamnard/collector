import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  listChromeProfilesWithCookies,
  preferredProfileFromLocalState,
  readPreferredProfileFromUserDataDir,
} from "./chrome-local-state-profiles.js";

describe("chrome-local-state-profiles", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prefers last_active_profiles over last_used", () => {
    expect(
      preferredProfileFromLocalState({
        profile: { last_used: "Profile 2", last_active_profiles: ["Profile 1"] },
      }),
    ).toBe("Profile 1");
  });

  it("falls back to last_used when last_active is empty", () => {
    expect(
      preferredProfileFromLocalState({
        profile: { last_used: "Default", last_active_profiles: [] },
      }),
    ).toBe("Default");
  });

  it("skips corrupt Local State instead of throwing", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-chrome-state-"));
    dirs.push(dir);
    writeFileSync(join(dir, "Local State"), "{not-json");
    expect(readPreferredProfileFromUserDataDir(dir)).toBeNull();
  });

  it("lists only profiles that have a Cookies file", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-chrome-profiles-"));
    dirs.push(dir);
    writeFileSync(
      join(dir, "Local State"),
      JSON.stringify({ profile: { last_used: "Default" } }),
    );
    mkdirSync(join(dir, "Default"), { recursive: true });
    writeFileSync(join(dir, "Default", "Cookies"), "");
    mkdirSync(join(dir, "Profile 2", "Network"), { recursive: true });
    writeFileSync(join(dir, "Profile 2", "Network", "Cookies"), "");
    mkdirSync(join(dir, "Profile 3"), { recursive: true });
    expect(listChromeProfilesWithCookies(dir)).toEqual(["Default", "Profile 2"]);
  });

  it("returns null on non-object Local State JSON root", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-chrome-array-"));
    dirs.push(dir);
    writeFileSync(join(dir, "Local State"), "[]");
    expect(readPreferredProfileFromUserDataDir(dir)).toBeNull();
  });
});
