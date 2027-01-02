/**
 * Guard: release-cache.yml and release.yml produce the same rust-cache key.
 * Auto-picked by listNodeTestRunnerAbsPaths → npm test.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function readWorkflow(name) {
  return readFileSync(join(root, ".github/workflows", name), "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
}

function buildJob(workflow) {
  const match = /^ {2}build-tauri:\n([\s\S]*?)(?=^ {2}\S|(?![\s\S]))/m.exec(workflow);
  assert.ok(match, "job `build-tauri` is missing; its id is part of the cache key");
  return match[1];
}

function steps(job) {
  return job.split(/^(?= {6}- )/m).slice(1);
}

function findStep(job, needle) {
  const found = steps(job).filter((step) => step.includes(needle));
  assert.equal(found.length, 1, `expected exactly one step with \`${needle}\``);
  return found[0];
}

function lines(step) {
  return step
    .split("\n")
    .map((line) => line.trim().replace(/^- /, ""))
    .filter(Boolean);
}

function cacheInputs(step) {
  return lines(step).filter(
    (line) => !/^(name|id|save-if): /.test(line),
  );
}

function aptPackages(step) {
  const all = lines(step);
  const start = all.indexOf("run: |");
  assert.notEqual(start, -1, "apt step has no `run: |` block");
  return all.slice(start);
}

function envBeforeCache(job) {
  const head = job.slice(0, job.indexOf("swatinem/rust-cache@"));
  return lines(head).filter((line) => /^env:|GITHUB_ENV/.test(line));
}

describe("release cache parity", () => {
  const release = readWorkflow("release.yml");
  const warm = readWorkflow("release-cache.yml");
  const ci = readWorkflow("ci.yml");
  const releaseJob = buildJob(release);
  const warmJob = buildJob(warm);

  it("uses the same runners", () => {
    const expected = [...releaseJob.matchAll(/- platform: (\S+)/g)].map((m) => m[1]);
    const matrix = /platform:\n((?: +- \S+\n)+)/.exec(warmJob);
    assert.ok(expected.length > 0 && matrix, "runner matrix not found");
    assert.deepEqual(lines(matrix[1]).sort(), expected.sort());
  });

  it("uses the same Rust toolchain", () => {
    const needle = "dtolnay/rust-toolchain@";
    assert.deepEqual(lines(findStep(warmJob, needle)), lines(findStep(releaseJob, needle)));
  });

  it("uses the same rust-cache inputs", () => {
    const needle = "swatinem/rust-cache@";
    assert.deepEqual(cacheInputs(findStep(warmJob, needle)), cacheInputs(findStep(releaseJob, needle)));
  });

  it("sets no env that could change the cache key", () => {
    for (const [workflow, job] of [[release, releaseJob], [warm, warmJob]]) {
      assert.doesNotMatch(workflow, /^env:/m);
      assert.deepEqual(envBeforeCache(job), []);
    }
  });

  it("installs the same Linux dependencies", () => {
    const needle = "apt-get install";
    assert.deepEqual(aptPackages(findStep(warmJob, needle)), aptPackages(findStep(releaseJob, needle)));
  });

  it("only the warm-up writes the release cache", () => {
    const needle = "swatinem/rust-cache@";
    assert.ok(lines(findStep(releaseJob, needle)).includes("save-if: false"));
    assert.doesNotMatch(findStep(warmJob, needle), /save-if:/);
  });

  it("CI does not write Rust caches on tags", () => {
    const cacheSteps = steps(ci).filter((step) => step.includes("swatinem/rust-cache@"));
    assert.ok(cacheSteps.length > 0);
    for (const step of cacheSteps) {
      assert.ok(lines(step).includes("save-if: ${{ github.ref_type != 'tag' }}"));
    }
  });
});
