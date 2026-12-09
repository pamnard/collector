/**
 * Integration test: real Playwright Chromium + bundled ms-playwright (#304).
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  renderResolvedPrintHtml,
  resolvePrintDocument,
} from "./build-item-print-html.js";
import { buildItemPrintModel } from "./item-print-model.js";
import { markdownSegmentToHtml } from "./markdown-to-print-html.js";
import {
  assertPlaywrightChromiumReady,
  createPlaywrightHtmlToPdf,
} from "./html-to-pdf.js";
import { buildGolosTextPrintFontCss, buildKatexPrintCss } from "./print-assets.js";

const packageRoot = join(
  fileURLToPath(new URL(".", import.meta.url)),
  "..",
  "..",
);
const hostCli = join(packageRoot, "dist", "host", "cli.js");
const browsersDir = join(packageRoot, "dist", "host", "ms-playwright");
const ensureChromiumScript = join(
  packageRoot,
  "scripts",
  "ensure-host-chromium.mjs",
);

const previousArgv1 = process.argv[1];

beforeAll(() => {
  if (!existsSync(browsersDir)) {
    const ensure = spawnSync(process.execPath, [ensureChromiumScript], {
      cwd: packageRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 180_000,
    });
    if (ensure.status !== 0) {
      throw new Error(
        `ensure-host-chromium failed: ${ensure.stderr || ensure.stdout}`,
      );
    }
  }
  if (!existsSync(browsersDir)) {
    throw new Error(
      `bundled ms-playwright missing after ensure: ${browsersDir}`,
    );
  }
  process.argv[1] = hostCli;
}, 180_000);

afterAll(() => {
  process.argv[1] = previousArgv1;
});

function fixturePrintHtml(): string {
  const bodyMarkdown = [
    "Привет, кириллица в PDF.",
    "",
    "Inline $E=mc^2$ math.",
    "",
    "```mermaid",
    "graph LR",
    "  A[Старт] --> B[Финиш]",
    "```",
  ].join("\n");

  const model = buildItemPrintModel({
    title: "Контракт PDF",
    body: bodyMarkdown,
    heroSrc: null,
  });

  const resolved = resolvePrintDocument(model, {
    fontCss: buildGolosTextPrintFontCss(),
    katexCss: buildKatexPrintCss(),
    heroDataUri: null,
    imageDataUri: () => null,
    videoStillDataUri: () => null,
  });

  const html = renderResolvedPrintHtml(resolved);
  expect(html).toContain("Привет");
  expect(markdownSegmentToHtml("$x$")).toContain("katex");
  return html;
}

describe("html-to-pdf integration (bundled Chromium)", () => {
  it("assertPlaywrightChromiumReady passes", async () => {
    await assertPlaywrightChromiumReady();
  });

  it("createPlaywrightHtmlToPdf emits a valid PDF for Cyrillic + KaTeX + mermaid", async () => {
    await assertPlaywrightChromiumReady();
    const htmlToPdf = createPlaywrightHtmlToPdf();
    const pdf = await htmlToPdf(fixturePrintHtml());
    expect(pdf.byteLength).toBeGreaterThan(500);
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe("%PDF-");
  }, 120_000);
});