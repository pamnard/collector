/**
 * Dashboard perf smoke — Playwright runner on OS-level :1420 (Tauri web UI).
 *
 *   npm run test:dashboard-perf
 *   node scripts/dashboard-perf-smoke.mjs
 *
 * Injects `window.__COLLECTOR_PERF_SMOKE_HOST__` so the UI dials the living
 * domain host without Tauri APIs (product stays Tauri-only; this is smoke-only).
 *
 * Env:
 *   COLLECTOR_DATA_DIR — read collector-service.base-url + host token (preferred)
 *   COLLECTOR_SERVICE_BASE_URL + COLLECTOR_HOST_TOKEN — explicit host dial
 *   WEB_SMOKE_URL — default http://127.0.0.1:1420/
 *   DASHBOARD_PERF_FOLDER_PATH — force target folder path
 *   DASHBOARD_PERF_MIN_ITEMS — default 30
 *   DASHBOARD_PERF_ITERATIONS — default 3
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { en, ru } from "@collector/shared";
import { spawnSupervisedHost } from "./lib/supervised-host-harness.mjs";

const STAND_URL = (process.env.WEB_SMOKE_URL?.trim() || "http://127.0.0.1:1420/").replace(
  /\/?$/,
  "/",
);
const MIN_ITEMS = Number(process.env.DASHBOARD_PERF_MIN_ITEMS ?? "30");
const ITERATIONS = Number(process.env.DASHBOARD_PERF_ITERATIONS ?? "3");
const FORCED_FOLDER = process.env.DASHBOARD_PERF_FOLDER_PATH?.trim() || null;
const READY_TIMEOUT_MS = 60_000;
const RUN_TIMEOUT_MS = 45_000;
const SHELL_SELECTOR = "[data-smoke-shell]";

function fail(message, details) {
  console.error("FAIL:", message);
  if (details) {
    console.error(details);
  }
  process.exitCode = 1;
}

async function probeStand(url) {
  try {
    const res = await fetch(url, { redirect: "manual" });
    void res.body?.cancel?.();
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

function median(values) {
  if (!values.length) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function summarizeRuns(runs) {
  const byKey = new Map();
  for (const run of runs) {
    const scenarioLabel = run.meta.scenario?.split("|")[0] ?? run.kind;
    const direction =
      run.meta.scenario?.includes("grid-to-table") ||
      run.meta.scenario?.includes("table-to-grid")
        ? run.meta.scenario.split("|")[1]
        : null;
    const key = direction
      ? `${scenarioLabel}|${direction}`
      : `${scenarioLabel}|${run.meta.viewMode}`;
    if (!byKey.has(key)) {
      byKey.set(key, []);
    }
    byKey.get(key).push(run);
  }
  const summary = [];
  for (const [key, group] of byKey) {
    summary.push({
      key,
      n: group.length,
      l1Med: median(group.map((r) => r.l1Ms).filter((v) => v != null)),
      l2Med: median(group.map((r) => r.l2Ms).filter((v) => v != null)),
      l3Med: median(group.map((r) => r.l3Ms).filter((v) => v != null)),
      queryMed: median(
        group.map((r) => r.phases.queryIndex).filter((v) => v != null),
      ),
      hydrateMed: median(
        group.map((r) => r.phases.applyIndexPage).filter((v) => v != null),
      ),
      coversMed: median(
        group.map((r) => r.phases.coverFlight).filter((v) => v != null),
      ),
      gridLayoutMed: median(
        group.map((r) => r.phases.gridLayout).filter((v) => v != null),
      ),
      tableMountMed: median(
        group.map((r) => r.phases.tableMount).filter((v) => v != null),
      ),
      intersectCleared: group.some((r) => r.intersectClearedCommitted === true),
    });
  }
  return summary;
}

// The live stand may run in any UI language.
function anyLocaleLabel(pick) {
  return new RegExp(`^(?:${[en, ru].map(pick).join("|")})$`);
}

async function ensureCollectionsPanel(page) {
  const collectionsBtn = page.getByRole("button", {
    name: anyLocaleLabel((catalog) => catalog.nav.collections),
  });
  if (await collectionsBtn.count()) {
    await collectionsBtn.first().click();
  }
}

async function listFolders(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("[data-dashboard-folder-path]")];
    return rows.map((btn) => {
      const path = btn.getAttribute("data-dashboard-folder-path") ?? "";
      const badge = btn.querySelector(".tabular-nums");
      const count = Number.parseInt(badge?.textContent?.trim() ?? "0", 10);
      return { path, count: Number.isFinite(count) ? count : 0 };
    });
  });
}

async function clickFolder(page, folderPath) {
  await page.waitForFunction(
    (path) =>
      [...document.querySelectorAll("[data-dashboard-folder-path]")].some(
        (el) => el.getAttribute("data-dashboard-folder-path") === path,
      ),
    folderPath,
    { timeout: READY_TIMEOUT_MS },
  );
  await page.evaluate((path) => {
    const buttons = document.querySelectorAll("[data-dashboard-folder-path]");
    for (const el of buttons) {
      if (el.getAttribute("data-dashboard-folder-path") === path) {
        if (!(el instanceof HTMLElement)) {
          throw new Error(`folder node is not clickable: ${path}`);
        }
        el.scrollIntoView({ block: "center" });
        el.click();
        return;
      }
    }
    throw new Error(`folder button not found: ${path}`);
  }, folderPath);
}

async function setViewMode(page, mode) {
  const label = anyLocaleLabel((catalog) => catalog.header[mode]);
  await page.getByRole("button", { name: label }).click();
}

async function setScenario(page, scenario) {
  await page.evaluate((name) => {
    window.__collectorDashboardPerf?.setNextScenario(name);
  }, scenario);
}

async function waitForLatestRun(page) {
  return page.evaluate(
    async ({ timeoutMs }) => {
      const bridge = window.__collectorDashboardPerf;
      if (!bridge) {
        throw new Error("dashboard perf bridge missing — use ?dashboardPerf=1");
      }
      const deadline = Date.now() + timeoutMs;
      let lastSeen = null;
      while (Date.now() < deadline) {
        const runs = bridge.dump();
        const last = runs[runs.length - 1];
        if (last && last.runId !== lastSeen) {
          lastSeen = last.runId;
          if (last.status !== "running") {
            return last;
          }
          try {
            return await bridge.waitForRun(
              last.runId,
              Math.max(500, deadline - Date.now()),
            );
          } catch {
            // continue polling
          }
        }
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      throw new Error("timed out waiting for dashboard perf run");
    },
    { timeoutMs: RUN_TIMEOUT_MS },
  );
}

async function assertShell(page) {
  const locator = page.locator(SHELL_SELECTOR).first();
  await locator.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
}

function pickFolders(folders) {
  const eligible = folders.filter((f) => f.count >= MIN_ITEMS);
  if (FORCED_FOLDER) {
    const target = folders.find((f) => f.path === FORCED_FOLDER);
    if (!target) {
      throw new Error(`DASHBOARD_PERF_FOLDER_PATH not found: ${FORCED_FOLDER}`);
    }
    const small = folders
      .filter((f) => f.path !== target.path)
      .sort((a, b) => a.count - b.count)[0];
    return { target, small: small ?? target };
  }
  if (!eligible.length) {
    throw new Error(
      `no folder with >= ${MIN_ITEMS} items (found ${folders.length} folders)`,
    );
  }
  const target = eligible.sort((a, b) => b.count - a.count)[0];
  const small =
    folders
      .filter((f) => f.path !== target.path)
      .sort((a, b) => a.count - b.count)[0] ?? target;
  return { target, small };
}

async function runFolderSwitch(page, { small, target, mode, scenario }) {
  await setScenario(page, scenario);
  await setViewMode(page, mode);
  await ensureCollectionsPanel(page);
  await clickFolder(page, small.path);
  await waitForLatestRun(page);
  await setScenario(page, scenario);
  await ensureCollectionsPanel(page);
  await clickFolder(page, target.path);
  return waitForLatestRun(page);
}

async function runViewModeSwitch(page, { target, from, to, scenario }) {
  await ensureCollectionsPanel(page);
  await clickFolder(page, target.path);
  await waitForLatestRun(page);
  await setScenario(page, scenario);
  await setViewMode(page, from);
  await waitForLatestRun(page);
  await setScenario(page, scenario);
  await setViewMode(page, to);
  return waitForLatestRun(page);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOST_CLI = join(ROOT, "packages/service/dist/host/cli.js");

async function resolvePerfSmokeHostConnection() {
  const baseUrlExplicit = process.env.COLLECTOR_SERVICE_BASE_URL?.trim();
  const tokenExplicit =
    process.env.COLLECTOR_HOST_TOKEN?.trim() ||
    process.env.COLLECTOR_SERVICE_HOST_TOKEN?.trim();
  if (baseUrlExplicit && tokenExplicit) {
    return { baseUrl: baseUrlExplicit, token: tokenExplicit, cleanup: async () => {} };
  }

  const dataDir = process.env.COLLECTOR_DATA_DIR?.trim();
  if (!dataDir) {
    throw new Error(
      "set COLLECTOR_DATA_DIR or COLLECTOR_SERVICE_BASE_URL + COLLECTOR_HOST_TOKEN for perf smoke host dial",
    );
  }

  const ipcDir = mkdtempSync(join(tmpdir(), "collector-perf-ipc-"));
  const sockPath =
    process.platform === "win32"
      ? `\\\\.\\pipe\\collector-perf-${Date.now()}`
      : join(ipcDir, "agent.sock");
  const supervised = await spawnSupervisedHost({
    cliPath: HOST_CLI,
    dataDir,
    agentIpcPath: sockPath,
    cwd: ROOT,
  });
  return {
    baseUrl: supervised.ready.baseUrl,
    token: supervised.token,
    cleanup: async () => {
      try {
        await supervised.stop();
      } finally {
        rmSync(ipcDir, { recursive: true, force: true });
      }
    },
  };
}

async function main() {
  if (!(await probeStand(STAND_URL))) {
    fail(
      `stand not reachable at ${STAND_URL} — raise OS-level Collector on :1420 first`,
    );
    return;
  }

  const hostConnection = await resolvePerfSmokeHostConnection();
  const perfUrl = `${STAND_URL}?dashboardPerf=1`;
  const browser = await chromium.launch({ headless: true });
  const collected = [];

  try {
    const page = await browser.newPage();
    await page.addInitScript((connection) => {
      window.__COLLECTOR_PERF_SMOKE_HOST__ = connection;
    }, { baseUrl: hostConnection.baseUrl, token: hostConnection.token });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(perfUrl, { waitUntil: "domcontentloaded", timeout: READY_TIMEOUT_MS });
    await assertShell(page);
    await ensureCollectionsPanel(page);
    await page.waitForSelector("[data-dashboard-folder-path]", {
      timeout: READY_TIMEOUT_MS,
    });

    const folders = await listFolders(page);
    const { target, small } = pickFolders(folders);
    console.log(
      `OK: target folder items>=${MIN_ITEMS} path=${target.path} count=${target.count}; small=${small.path} count=${small.count}`,
    );

    for (let i = 0; i < ITERATIONS; i += 1) {
      collected.push(
        await runFolderSwitch(page, {
          small,
          target,
          mode: "grid",
          scenario: `A-cold|grid|${i}`,
        }),
      );
      collected.push(
        await runFolderSwitch(page, {
          small,
          target,
          mode: "table",
          scenario: `A-cold|table|${i}`,
        }),
      );
      await ensureCollectionsPanel(page);
      await clickFolder(page, small.path);
      await waitForLatestRun(page);
      await setScenario(page, `A-warm|grid|${i}`);
      await setViewMode(page, "grid");
      await waitForLatestRun(page);
      await setScenario(page, `A-warm|grid|${i}`);
      await ensureCollectionsPanel(page);
      await clickFolder(page, target.path);
      collected.push(await waitForLatestRun(page));
      collected.push(
        await runViewModeSwitch(page, {
          target,
          from: "table",
          to: "grid",
          scenario: `B|table-to-grid|${i}`,
        }),
      );
      collected.push(
        await runViewModeSwitch(page, {
          target,
          from: "grid",
          to: "table",
          scenario: `B|grid-to-table|${i}`,
        }),
      );
    }

    const summary = summarizeRuns(collected);
    const payload = { standUrl: STAND_URL, target, small, runs: collected, summary };
    console.log(JSON.stringify(payload, null, 2));
  } finally {
    await browser.close();
    await hostConnection.cleanup();
  }
}

try {
  await main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
