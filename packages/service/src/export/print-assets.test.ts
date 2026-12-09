import { describe, expect, it } from "vitest";
import {
  buildGolosTextPrintFontCss,
  buildKatexPrintCss,
} from "./print-assets.js";

describe("print asset resolution (#304)", () => {
  it("resolves Golos Text and KaTeX packages from node_modules", () => {
    const golos = buildGolosTextPrintFontCss();
    expect(golos).toMatch(/@font-face/);
    expect(golos).toMatch(/golos-text-latin-400-normal/);
    expect(golos).toMatch(/file:\/\//);

    const katex = buildKatexPrintCss();
    expect(katex).toMatch(/\.katex/);
    expect(katex).toMatch(/file:\/\//);
  });
});