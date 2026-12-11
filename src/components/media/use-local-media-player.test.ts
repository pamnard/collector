import { describe, expect, it } from "vitest";
import {
  formatMediaTime,
  isPlayAbortError,
} from "./use-local-media-player";

describe("formatMediaTime", () => {
  it("formats seconds and hours", () => {
    expect(formatMediaTime(0)).toBe("0:00");
    expect(formatMediaTime(65)).toBe("1:05");
    expect(formatMediaTime(3661)).toBe("1:01:01");
    expect(formatMediaTime(Number.NaN)).toBe("0:00");
  });
});

describe("isPlayAbortError", () => {
  it("treats AbortError / aborted play as non-fatal", () => {
    const abort = Object.assign(new Error("The operation was aborted."), {
      name: "AbortError",
    });
    expect(isPlayAbortError(abort)).toBe(true);
    expect(isPlayAbortError(new Error("The operation was aborted."))).toBe(
      true,
    );
    expect(
      isPlayAbortError(
        new Error(
          "The play() request was interrupted because the media was removed from the document.",
        ),
      ),
    ).toBe(true);
    expect(isPlayAbortError(new Error("decode failed"))).toBe(false);
  });
});
