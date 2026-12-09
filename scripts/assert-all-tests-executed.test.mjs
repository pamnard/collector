/**
 * Guard: every *.test.{ts,tsx,mjs} is run by vitest (workspace or root) or node:test discovery;
 * no stray .only / undocumented .skip.
 */
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  findFocusAndSkipViolations,
  isCoveredByNpmTestHarness,
  listAllRepoTestFiles,
  listNodeTestRunnerAbsPaths,
} from "./lib/test-file-discovery.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const allTestFiles = listAllRepoTestFiles(root);

describe("all tests are registered in npm test harness", () => {
  it("covers every test file under src/, packages/*/src/, scripts/", () => {
    const uncovered = [];
    for (const file of allTestFiles) {
      if (!isCoveredByNpmTestHarness(root, file.relPath, file.runner)) {
        uncovered.push(`${file.relPath} (runner=${file.runner})`);
      }
    }
    assert.deepEqual(
      uncovered,
      [],
      `orphan test files (not vitest workspace, root vitest, or node:test discovery): ${uncovered.join(", ")}`,
    );
  });

  it("node:test discovery list matches node:test files in src/ and scripts/", () => {
    const expected = allTestFiles
      .filter(
        (f) =>
          f.runner === "node-test" &&
          (f.relPath.startsWith("src/") || f.relPath.startsWith("scripts/")) &&
          f.relPath !== "scripts/assert-all-tests-executed.test.mjs",
      )
      .map((f) => f.absPath)
      .sort();

    const discovered = listNodeTestRunnerAbsPaths(root);
    assert.deepEqual(discovered, expected);
  });

  it("forbids .only and undocumented .skip in test files", () => {
    const violations = [];
    for (const file of allTestFiles) {
      violations.push(...findFocusAndSkipViolations(file.absPath));
    }
    assert.deepEqual(
      violations,
      [],
      violations.length > 0 ? violations.join("\n") : undefined,
    );
  });
});
