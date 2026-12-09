/**
 * Shared discovery for Vitest vs node:test files across the repo test harness.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const TEST_NAME_RE = /\.test\.(ts|tsx|mjs)$/;

const USES_NODE_TEST_RE =
  /from\s+["']node:test["']|require\s*\(\s*["']node:test["']\s*\)/;
const USES_VITEST_RE = /from\s+["']vitest["']/;

export const PACKAGE_VITEST_WORKSPACES = [
  "shared",
  "db",
  "core",
  "service",
  "client",
  "cli",
  "mcp",
];

/** @param {string} name */
export function isTestFileName(name) {
  return TEST_NAME_RE.test(name);
}

/** @param {string} source */
export function sourceUsesNodeTest(source) {
  return USES_NODE_TEST_RE.test(source);
}

/** @param {string} source */
export function sourceUsesVitest(source) {
  return USES_VITEST_RE.test(source);
}

/**
 * @param {string} filePath
 * @returns {"node-test" | "vitest" | "unknown"}
 */
export function classifyTestSource(filePath) {
  const source = readFileSync(filePath, "utf8");
  if (sourceUsesNodeTest(source)) {
    return "node-test";
  }
  if (sourceUsesVitest(source)) {
    return "vitest";
  }
  if (filePath.endsWith(".test.tsx")) {
    return "vitest";
  }
  return "unknown";
}

/**
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
export function walkTestFiles(dir, out = []) {
  if (!existsSync(dir)) {
    return out;
  }
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      walkTestFiles(path, out);
      continue;
    }
    if (isTestFileName(name)) {
      out.push(path);
    }
  }
  return out;
}

/**
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function listTestScanRoots(repoRoot) {
  const roots = [join(repoRoot, "src")];
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    for (const ent of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) {
        continue;
      }
      const src = join(packagesDir, ent.name, "src");
      if (existsSync(src)) {
        roots.push(src);
      }
    }
  }
  roots.push(join(repoRoot, "scripts"));
  return roots;
}

/** @type {Map<string, { absPath: string, relPath: string, runner: "node-test" | "vitest" | "unknown" }[]>} */
const allRepoTestFilesCache = new Map();

/**
 * @param {string} repoRoot
 * @returns {{ absPath: string, relPath: string, runner: "node-test" | "vitest" | "unknown" }[]}
 */

export function listAllRepoTestFiles(repoRoot) {
  const cached = allRepoTestFilesCache.get(repoRoot);
  if (cached) {
    return cached;
  }
  const files = [];
  for (const root of listTestScanRoots(repoRoot)) {
    for (const absPath of walkTestFiles(root)) {
      const relPath = relative(repoRoot, absPath).split("\\").join("/");
      files.push({
        absPath,
        relPath,
        runner: classifyTestSource(absPath),
      });
    }
  }
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  allRepoTestFilesCache.set(repoRoot, files);
  return files;
}

/**
 * node:test files under src/ and scripts/ executed via `node --test`.
 *
 * @param {string} repoRoot
 * @returns {string[]}
 */
const NODE_TEST_RUNNER_SKIP = new Set([
  "scripts/assert-all-tests-executed.test.mjs",
]);

export function listNodeTestRunnerAbsPaths(repoRoot) {
  return listAllRepoTestFiles(repoRoot)
    .filter(
      (f) =>
        f.runner === "node-test" &&
        (f.relPath.startsWith("src/") || f.relPath.startsWith("scripts/")) &&
        !NODE_TEST_RUNNER_SKIP.has(f.relPath),
    )
    .map((f) => f.absPath);
}

/**
 * Vitest exclude globs for root `vitest.config.ts` (node:test `.test.ts` under src/).
 * Scans only `src/` — packages and scripts are not included by root vitest.
 *
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function listRootVitestNodeTestExcludeGlobs(repoRoot) {
  const out = [];
  for (const absPath of walkTestFiles(join(repoRoot, "src"))) {
    if (classifyTestSource(absPath) !== "node-test") {
      continue;
    }
    out.push(relative(repoRoot, absPath).split("\\").join("/"));
  }
  out.sort();
  return out;
}

/**
 * Whether a test file is executed by the full `npm test` harness.
 *
 * @param {string} repoRoot
 * @param {string} relPath
 * @param {"node-test" | "vitest" | "unknown"} runner
 * @returns {boolean}
 */
export function isCoveredByNpmTestHarness(repoRoot, relPath, runner) {
  if (runner === "unknown") {
    return false;
  }
  const pkgMatch = relPath.match(/^packages\/([^/]+)\/src\//);
  if (pkgMatch) {
    const pkg = pkgMatch[1];
    if (!PACKAGE_VITEST_WORKSPACES.includes(pkg)) {
      return false;
    }
    return (
      runner === "vitest" &&
      existsSync(join(repoRoot, "packages", pkg, "vitest.config.ts"))
    );
  }
  if (relPath.startsWith("src/")) {
    return runner === "node-test" || runner === "vitest";
  }
  if (relPath.startsWith("scripts/")) {
    return runner === "node-test";
  }
  return false;
}

const ONLY_RE = /\b(?:it|test|describe)\.only\b/;
const SKIP_RE = /\b(?:it|test|describe)\.skip\b/;
const SKIP_COMMENT_RE = /skip:|intentional/i;

/**
 * @param {string} filePath
 * @returns {string[]}
 */
export function findFocusAndSkipViolations(filePath) {
  const source = readFileSync(filePath, "utf8");
  const lines = source.split("\n");
  const violations = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (ONLY_RE.test(line)) {
      violations.push(`${filePath}:${i + 1}: forbidden .only`);
      continue;
    }
    if (!SKIP_RE.test(line)) {
      continue;
    }
    const windowStart = Math.max(0, i - 2);
    const windowText = lines.slice(windowStart, i + 1).join("\n");
    if (!SKIP_COMMENT_RE.test(windowText)) {
      violations.push(
        `${filePath}:${i + 1}: .skip without nearby 'skip:' or 'intentional' comment`,
      );
    }
  }
  return violations;
}