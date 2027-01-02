/**
 * Automated publication screenshot generator for Collector.
 *
 * Launches an isolated Showcase Vault + supervised Node domain host + static
 * SPA server on ephemeral ports (never touches :1420), captures HiDPI UI views
 * via Playwright, and wraps each shot in an Ubuntu Dark window frame.
 *
 * Usage:
 *   npm run screenshots
 *   node scripts/screenshots/generate-screenshots.mjs --sync-readme
 *   node scripts/screenshots/generate-screenshots.mjs --only hero-dark,reader-toc
 *   node scripts/screenshots/generate-screenshots.mjs --out-dir site/assets/screenshots
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "playwright";
import { spawnSupervisedHost } from "../lib/supervised-host-harness.mjs";
import { composeUbuntuFrame } from "./frame-composer.mjs";
import { createShowcaseVault, SHOWCASE_IDS } from "./showcase-vault.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const DIST_DIR = join(ROOT, "dist");
const SERVICE_CLI = join(ROOT, "packages/service/dist/host/cli.js");
const BUNDLED_MS_PLAYWRIGHT = join(
  ROOT,
  "packages/service/dist/host/ms-playwright",
);
const LOCAL_TRANSFORMERS_CACHE = join(ROOT, "src-tauri/resources/.cache");

const VIEWPORT = { width: 2240, height: 1260 };

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

const README_SYNC_MAP = [
  ["hero-dark.webp", "hero-dark.webp"],
  ["hero-light.webp", "hero-light.webp"],
  ["table-view.webp", "view-table.webp"],
  ["reader-toc.webp", "reader-toc.webp"],
  ["reader-media.webp", "reader-sidecar.webp"],
  ["reader-related.webp", "reader-related.webp"],
  ["source-editor.webp", "source-editor.webp"],
  ["feature-folders.webp", "feature-folders.webp"],
  ["feature-tags.webp", "feature-tags.webp"],
  ["feature-search.webp", "feature-search.webp"],
  ["feature-mcp.webp", "feature-mcp.webp"],
];

function resolveBundledChromiumExecutable() {
  if (!existsSync(BUNDLED_MS_PLAYWRIGHT)) {
    return undefined;
  }
  for (const entry of readdirSync(BUNDLED_MS_PLAYWRIGHT)) {
    if (!entry.startsWith("chromium-")) continue;
    const candidate = join(
      BUNDLED_MS_PLAYWRIGHT,
      entry,
      "chrome-linux64",
      "chrome",
    );
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function parseArgs(argv) {
  let outDir = join(ROOT, "site/assets/screenshots");
  let syncReadme = false;
  let only = null;
  let scale = 1.25;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out-dir" && argv[i + 1]) {
      outDir = resolve(ROOT, argv[++i]);
    } else if (arg === "--sync-readme") {
      syncReadme = true;
    } else if (arg === "--only" && argv[i + 1]) {
      only = new Set(
        argv[++i]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === "--scale" && argv[i + 1]) {
      scale = Number(argv[++i]) || 2;
    }
  }
  return { outDir, syncReadme, only, scale };
}

/**
 * Lightweight static SPA server for `dist/` on an ephemeral port (127.0.0.1:0).
 */
async function startDistServer(distDir) {
  const indexHtml = readFileSync(join(distDir, "index.html"));
  const server = http.createServer((req, res) => {
    const rawUrl = (req.url ?? "/").split("?")[0];
    const safeRel = rawUrl.replace(/^\/+/, "");
    const candidate = resolve(distDir, safeRel);

    if (
      candidate.startsWith(distDir) &&
      existsSync(candidate) &&
      statSync(candidate).isFile()
    ) {
      const ext = extname(candidate).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(readFileSync(candidate));
      return;
    }

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(indexHtml);
  });

  await new Promise((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => resolveReady());
  });

  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
      }),
  };
}

async function waitForSettledUi(page, extraMs = 450) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    const imgs = [...document.querySelectorAll("img")];
    await Promise.all(
      imgs.map((img) => {
        if (img.complete) return Promise.resolve();
        return new Promise((done) => {
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
          setTimeout(done, 4_000);
        });
      }),
    );
  });
  await page.mouse.move(4, 4);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    // Dismiss any transient background-job error toasts (e.g. offline embeddings fetch)
    const alertHost = document.querySelector('[aria-live="polite"]');
    if (alertHost instanceof HTMLElement) {
      alertHost.style.display = "none";
    }
  });
  await page.waitForTimeout(extraMs);
}

async function ensureTheme(page, targetTheme) {
  const isDark = await page.evaluate(() =>
    document.documentElement.classList.contains("dark"),
  );
  if ((targetTheme === "dark") === isDark) {
    return;
  }
  const label =
    targetTheme === "dark" ? "Switch to dark theme" : "Switch to light theme";
  await page.getByRole("button", { name: label }).click();
  await page.waitForFunction(
    (wantDark) => document.documentElement.classList.contains("dark") === wantDark,
    targetTheme === "dark",
    { timeout: 10_000 },
  );
  await page.waitForTimeout(250);
}

async function ensureViewMode(page, mode) {
  const label = mode === "grid" ? "Grid" : "Table";
  const btn = page.getByRole("button", { name: label, exact: true });
  if (await btn.count()) {
    await btn.first().click();
    await page.waitForTimeout(300);
  }
}

async function expandAllFolders(page) {
  // Click any collapsed folder chevron buttons inside the sidebar tree.
  for (let pass = 0; pass < 3; pass++) {
    const expandedAny = await page.evaluate(() => {
      let clicked = 0;
      const toggles = document.querySelectorAll(
        'button[aria-expanded="false"]',
      );
      for (const el of toggles) {
        if (el instanceof HTMLElement) {
          el.click();
          clicked++;
        }
      }
      return clicked;
    });
    if (!expandedAny) break;
    await page.waitForTimeout(150);
  }
}

async function waitForDashboardCards(page) {
  await page.waitForSelector("[data-smoke-shell]", { timeout: 30_000 });
  await page.waitForFunction(
    () => document.querySelectorAll('main [role="button"]').length >= 6,
    { timeout: 30_000 },
  );
}

/**
 * Captures the top-left corner of the framed Ubuntu window (preserving window
 * chrome, rounded top-left corner, rail, and header) as crisp WebP.
 */
async function captureCornerShot({
  browser,
  page,
  name,
  outDir,
  scale,
  width,
  height,
}) {
  const rawPng = await page.screenshot({ type: "png" });
  const outWebpPath = join(outDir, `${name}.webp`);
  await composeUbuntuFrame({
    browser,
    rawPngBuffer: rawPng,
    viewportWidth: VIEWPORT.width,
    viewportHeight: VIEWPORT.height,
    title: "Collector",
    deviceScaleFactor: scale,
    outWebpPath,
    cropTopLeft: { width, height },
  });
  console.log(`  ✓ ${name}.webp (top-left corner ${width}x${height})`);
}
async function captureShot({ browser, page, name, outDir, scale }) {
  const rawPng = await page.screenshot({ type: "png" });
  const outWebpPath = join(outDir, `${name}.webp`);
  await composeUbuntuFrame({
    browser,
    rawPngBuffer: rawPng,
    viewportWidth: VIEWPORT.width,
    viewportHeight: VIEWPORT.height,
    title: "Collector",
    deviceScaleFactor: scale,
    outWebpPath,
  });
  console.log(`  ✓ ${name}.webp (full window)`);
}

async function main() {
  const { outDir, syncReadme, only, scale } = parseArgs(process.argv.slice(2));

  if (!existsSync(join(DIST_DIR, "index.html"))) {
    throw new Error("dist/index.html not found. Run `npm run build` first.");
  }
  if (!existsSync(SERVICE_CLI)) {
    throw new Error(
      "packages/service/dist/host/cli.js not found. Run `npm run build:packages` first.",
    );
  }
  const bundledExecutable = resolveBundledChromiumExecutable();

  mkdirSync(outDir, { recursive: true });

  const workDir = mkdtempSync(join(tmpdir(), "collector-screenshots-"));
  const dataDir = join(workDir, "data");
  const configDir = join(workDir, "config");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(configDir, { recursive: true });
  // Selectors below and published screenshots expect the English UI.
  writeFileSync(join(configDir, "settings.json"), JSON.stringify({ locale: "en" }));

  let host = null;
  let distServer = null;
  let browser = null;

  try {
    console.log("==> Building synthetic Showcase Vault...");
    await createShowcaseVault(dataDir);
    if (existsSync(LOCAL_TRANSFORMERS_CACHE)) {
      symlinkSync(LOCAL_TRANSFORMERS_CACHE, join(dataDir, "transformers-cache"));
    }

    console.log("==> Starting isolated domain host & static UI server...");
    host = await spawnSupervisedHost({
      cliPath: SERVICE_CLI,
      dataDir,
      configDir,
      cwd: ROOT,
      timeoutMs: 30_000,
    });
    distServer = await startDistServer(DIST_DIR);

    const xdgConfig = join(workDir, "xdg-config");
    const xdgCache = join(workDir, "xdg-cache");
    mkdirSync(xdgConfig, { recursive: true });
    mkdirSync(xdgCache, { recursive: true });

    browser = await chromium.launch({
      headless: true,
      ...(bundledExecutable ? { executablePath: bundledExecutable } : {}),
      args: ["--disable-crash-reporter", "--no-sandbox"],
      env: {
        ...process.env,
        HOME: workDir,
        XDG_CONFIG_HOME: xdgConfig,
        XDG_CACHE_HOME: xdgCache,
      },
    });
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: scale,
      colorScheme: "dark",
      locale: "en-US",
    });

    await context.addInitScript(
      ({ baseUrl, token }) => {
        window.__COLLECTOR_PERF_SMOKE_HOST__ = { baseUrl, token };
        const style = document.createElement("style");
        style.textContent = '[aria-live="polite"] { display: none !important; }';
        document.addEventListener("DOMContentLoaded", () => {
          document.head.appendChild(style);
        });
      },
      { baseUrl: host.ready.baseUrl, token: host.token },
    );

    const page = await context.newPage();
    page.setDefaultTimeout(25_000);

    const shouldRun = (name) => !only || only.has(name);

    console.log("==> Opening Collector UI...");
    await page.goto(`${distServer.baseUrl}/`, { waitUntil: "domcontentloaded" });
    await waitForDashboardCards(page);

    // Helper: ensure left sidebar drawer is open on the requested rail tab
    async function openSidebarTab(tabName) {
      const tabBtn = page.getByRole("button", { name: tabName }).first();
      const isDrawerVisibleWithTitle = () =>
        page.evaluate((title) => {
          const headings = [...document.querySelectorAll("h1, h2, span, div")];
          return headings.some((el) => {
            if (el.children.length > 0) return false;
            const txt = el.textContent?.trim();
            if (txt !== title) return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.left >= 44 && rect.left < 280 && rect.top < 80;
          });
        }, tabName);

      if (await isDrawerVisibleWithTitle()) {
        return;
      }
      await tabBtn.click();
      await page.waitForTimeout(250);
      if (!(await isDrawerVisibleWithTitle())) {
        await tabBtn.click();
        await page.waitForTimeout(250);
      }
    }

    async function scrollArticleToElement(selector, offsetPx = -24) {
      await page.evaluate(
        ({ sel, offset }) => {
          const target = document.querySelector(sel);
          if (!target) return;
          let parent = target.parentElement;
          while (parent) {
            const cs = getComputedStyle(parent);
            if (
              (cs.overflowY === "auto" || cs.overflowY === "scroll") &&
              parent.scrollHeight > parent.clientHeight + 20
            ) {
              const targetRect = target.getBoundingClientRect();
              const parentRect = parent.getBoundingClientRect();
              parent.scrollTop += targetRect.top - parentRect.top + offset;
              return;
            }
            parent = parent.parentElement;
          }
          target.scrollIntoView({ block: "start" });
        },
        { sel: selector, offset: offsetPx },
      );
    }

    async function scrollArticleToBottom() {
      await page.evaluate(() => {
        const article = document.querySelector("article");
        let parent = article?.parentElement ?? null;
        while (parent) {
          const cs = getComputedStyle(parent);
          if (
            (cs.overflowY === "auto" || cs.overflowY === "scroll") &&
            parent.scrollHeight > parent.clientHeight + 20
          ) {
            parent.scrollTop = parent.scrollHeight;
            return;
          }
          parent = parent.parentElement;
        }
        window.scrollTo(0, document.body.scrollHeight);
      });
    }

    // 1. hero-dark: Dark theme, expanded multi-level folders, masonry grid
    if (shouldRun("hero-dark")) {
      await ensureTheme(page, "dark");
      await openSidebarTab("Collections");
      await expandAllFolders(page);
      await ensureViewMode(page, "grid");
      await waitForSettledUi(page, 600);
      await captureShot({ browser, page, name: "hero-dark", outDir, scale });
    }

    // 2. hero-light: Light theme, masonry grid
    if (shouldRun("hero-light")) {
      await ensureTheme(page, "light");
      await openSidebarTab("Collections");
      await expandAllFolders(page);
      await ensureViewMode(page, "grid");
      await waitForSettledUi(page, 600);
      await captureShot({ browser, page, name: "hero-light", outDir, scale });
      await ensureTheme(page, "dark");
    }

    // 3. feature-folders: Top-left corner of window showing folder tree + grid edge
    if (shouldRun("feature-folders")) {
      await ensureTheme(page, "dark");
      await openSidebarTab("Collections");
      await expandAllFolders(page);
      await ensureViewMode(page, "grid");
      await waitForSettledUi(page, 450);
      await captureCornerShot({
        browser,
        page,
        name: "feature-folders",
        outDir,
        scale,
        width: 780,
        height: 760,
      });
    }

    // 4. feature-tags: Top-left corner of window showing Tags panel + filtered cards
    if (shouldRun("feature-tags")) {
      await ensureTheme(page, "dark");
      await openSidebarTab("Tags");
      await page.waitForTimeout(300);
      const tagBtn = page.locator("button", { hasText: "local-first" }).first();
      if (await tagBtn.count()) {
        await tagBtn.click();
      }
      await openSidebarTab("Tags");
      await waitForSettledUi(page, 450);
      await captureCornerShot({
        browser,
        page,
        name: "feature-tags",
        outDir,
        scale,
        width: 780,
        height: 760,
      });
    }

    // 5. feature-search: Top-left corner of window showing FTS5 search panel + results
    if (shouldRun("feature-search")) {
      await ensureTheme(page, "dark");
      await openSidebarTab("Search");
      await page.waitForTimeout(250);
      const searchInput = page.locator('input[placeholder*="Search"]').first();
      await searchInput.fill("Local-First");
      await page.waitForFunction(
        () => document.querySelectorAll("ul li button").length >= 3,
        { timeout: 15_000 },
      );
      await waitForSettledUi(page, 450);
      await captureCornerShot({
        browser,
        page,
        name: "feature-search",
        outDir,
        scale,
        width: 780,
        height: 760,
      });
    }

    // 6. table-view: Full window dense sortable table view
    if (shouldRun("table-view")) {
      await ensureTheme(page, "dark");
      await page.goto(`${distServer.baseUrl}/`, { waitUntil: "domcontentloaded" });
      await waitForDashboardCards(page);
      await openSidebarTab("Collections");
      await expandAllFolders(page);
      await ensureViewMode(page, "table");
      await page.waitForSelector("table", { timeout: 15_000 });
      await waitForSettledUi(page, 450);
      await captureShot({ browser, page, name: "table-view", outDir, scale });
      await ensureViewMode(page, "grid");
    }

    // 7. reader-toc: Full window Markdown + Mermaid + KaTeX + right-hand TOC
    if (shouldRun("reader-toc")) {
      await ensureTheme(page, "dark");
      await page.goto(
        `${distServer.baseUrl}/item/${SHOWCASE_IDS.architectureMermaid}`,
        { waitUntil: "domcontentloaded" },
      );
      await page.waitForSelector("article", { timeout: 20_000 });
      await page
        .waitForSelector("article svg", { timeout: 15_000 })
        .catch(() => {});
      await page
        .waitForSelector(".katex", { timeout: 10_000 })
        .catch(() => {});
      await waitForSettledUi(page, 400);
      await scrollArticleToElement("h2#data-flow, article h2:nth-of-type(2)", -24);
      await waitForSettledUi(page, 500);
      await captureShot({ browser, page, name: "reader-toc", outDir, scale });
    }

    // 8. reader-media: Full window article with local photos + Media aside
    if (shouldRun("reader-media")) {
      await ensureTheme(page, "dark");
      await page.goto(
        `${distServer.baseUrl}/item/${SHOWCASE_IDS.typographyMedia}`,
        { waitUntil: "domcontentloaded" },
      );
      await page.waitForSelector("article img", { timeout: 20_000 });
      await waitForSettledUi(page, 400);
      await scrollArticleToElement("h2#why-measure-matters, article h2", -24);
      await waitForSettledUi(page, 500);
      await captureShot({ browser, page, name: "reader-media", outDir, scale });
    }

    // 9. reader-related: Full window showing bottom of article + full 4x2 Related bento grid
    if (shouldRun("reader-related")) {
      await ensureTheme(page, "dark");
      await page.goto(
        `${distServer.baseUrl}/item/${SHOWCASE_IDS.architectureMermaid}`,
        { waitUntil: "domcontentloaded" },
      );
      await page.waitForSelector('[data-testid="item-related-panel"]', {
        timeout: 20_000,
      });
      await scrollArticleToBottom();
      const relatedTab = page.getByRole("tab", { name: "Related" }).first();
      await relatedTab.waitFor({ state: "visible", timeout: 15_000 });
      await relatedTab.click();
      await page.waitForFunction(
        () =>
          document.querySelectorAll('[data-testid="item-related-panel"] button img')
            .length >= 3,
        { timeout: 15_000 },
      );
      await scrollArticleToBottom();
      await waitForSettledUi(page, 600);
      await captureShot({ browser, page, name: "reader-related", outDir, scale });
    }

    // 10. source-editor: Full window CodeMirror YAML + Markdown source editor
    if (shouldRun("source-editor")) {
      await ensureTheme(page, "dark");
      await page.goto(
        `${distServer.baseUrl}/item/${SHOWCASE_IDS.architectureMermaid}`,
        { waitUntil: "domcontentloaded" },
      );
      await page.waitForSelector('button[aria-label="Source text"]', {
        timeout: 20_000,
      });
      await page.getByRole("button", { name: "Source text" }).click();
      await page.waitForSelector(".cm-editor", { timeout: 15_000 });
      await waitForSettledUi(page, 500);
      await captureShot({ browser, page, name: "source-editor", outDir, scale });
    }

    // 11. feature-mcp: Top-left corner of window showing Settings / MCP + JSON config
    if (shouldRun("feature-mcp")) {
      await ensureTheme(page, "dark");
      await page.goto(`${distServer.baseUrl}/settings?section=mcp`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForSelector("pre, code", { timeout: 15_000 });
      await waitForSettledUi(page, 500);
      await captureCornerShot({
        browser,
        page,
        name: "feature-mcp",
        outDir,
        scale,
        width: 860,
        height: 820,
      });
    }

    await context.close();

    if (syncReadme) {
      const ghAssets = join(ROOT, ".github/assets");
      mkdirSync(ghAssets, { recursive: true });
      for (const [srcName, dstName] of README_SYNC_MAP) {
        const srcPath = join(outDir, srcName);
        if (existsSync(srcPath)) {
          copyFileSync(srcPath, join(ghAssets, dstName));
          console.log(`  ↳ synced .github/assets/${dstName}`);
        }
      }
    }

    console.log(`\nDone! Screenshots saved to: ${outDir}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (distServer) await distServer.close().catch(() => {});
    if (host) await host.stop().catch(() => {});
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("FAIL:", err instanceof Error ? err.stack || err.message : err);
  process.exitCode = 1;
});
