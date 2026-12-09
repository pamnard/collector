import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveYtdlpBinary } from "./resolve-ytdlp.js";

describe("resolveYtdlpBinary", () => {
  const previous = process.env.COLLECTOR_YT_DLP;

  afterEach(() => {
    if (previous === undefined) {
      delete process.env.COLLECTOR_YT_DLP;
    } else {
      process.env.COLLECTOR_YT_DLP = previous;
    }
  });

  it("honors COLLECTOR_YT_DLP when the path exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-ytdlp-"));
    const bin = join(dir, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
    writeFileSync(bin, "");
    process.env.COLLECTOR_YT_DLP = bin;
    expect(resolveYtdlpBinary()).toBe(bin);
    rmSync(dir, { recursive: true, force: true });
  });

  it("returns null when COLLECTOR_YT_DLP points at a missing file", () => {
    process.env.COLLECTOR_YT_DLP = join(tmpdir(), "no-such-yt-dlp");
    expect(resolveYtdlpBinary()).toBeNull();
  });
});