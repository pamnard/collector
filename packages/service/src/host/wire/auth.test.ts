import { describe, expect, it } from "vitest";
import { generateServiceHostToken, tokensEqual } from "./auth.js";

describe("service host auth helpers", () => {
  it("generateServiceHostToken returns non-empty distinct values", () => {
    const a = generateServiceHostToken();
    const b = generateServiceHostToken();
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(a).not.toBe(b);
  });

  it("tokensEqual is length-safe", () => {
    expect(tokensEqual("abc", "abc")).toBe(true);
    expect(tokensEqual("abc", "abd")).toBe(false);
    expect(tokensEqual("abc", "ab")).toBe(false);
  });
});
