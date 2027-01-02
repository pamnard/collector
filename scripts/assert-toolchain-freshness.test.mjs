/**
 * Guard: host toolchain pins stay fresh and product metadata aligns with pins.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  evaluateYtDlpPinFreshness,
  loadHostToolchainPins,
} from "./lib/host-toolchain-pins.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Strip npm range prefixes for equality across workspaces. */
function normalizeDeclaredVersion(raw) {
  return String(raw).replace(/^[\^~]/, "").trim();
}

function listWorkspacePackageJsonPaths() {
  const paths = [join(root, "package.json")];
  const packagesDir = join(root, "packages");
  for (const name of readdirSync(packagesDir)) {
    const candidate = join(packagesDir, name, "package.json");
    if (existsSync(candidate)) {
      paths.push(candidate);
    }
  }
  return paths;
}

function collectDeclaredDeps(pkg) {
  return {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
    ...(pkg.optionalDependencies ?? {}),
  };
}

/** @param {string} v */
function parseSemverTriple(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  assert.ok(m, `invalid semver triple: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * @param {[number, number, number]} a
 * @param {[number, number, number]} b
 */
function cmpSemver(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }
  return 0;
}

/** Caret range includes pinned version (npm semver subset). */
function caretRangeIncludes(range, version) {
  assert.ok(range.startsWith("^"), `expected caret range, got ${range}`);
  const base = parseSemverTriple(range.slice(1));
  const ver = parseSemverTriple(version);
  if (base[0] > 0) {
    return ver[0] === base[0] && cmpSemver(ver, base) >= 0;
  }
  if (base[1] > 0) {
    return ver[0] === 0 && ver[1] === base[1] && cmpSemver(ver, base) >= 0;
  }
  return ver[0] === 0 && ver[1] === 0 && cmpSemver(ver, base) >= 0;
}

function readJson(rel) {
  return JSON.parse(readFileSync(join(root, rel), "utf8"));
}

describe("toolchain freshness and metadata guard", () => {
  const pins = loadHostToolchainPins();

  it("yt-dlp pin is YYYY.MM.DD and not older than maxAgeDays", () => {
    const status = evaluateYtDlpPinFreshness(pins);
    assert.ok(
      status.fresh,
      `yt-dlp ${status.pinned} is ${status.ageDays} days old; max ${status.maxAgeDays}`,
    );
  });

  it("@collector/service package.json deps match toolchain pins", () => {
    const service = readJson("packages/service/package.json");
    const deps = service.dependencies;

    assert.equal(deps.playwright, pins.playwright.version);
    assert.equal(deps.sharp, pins.sharp.version);
    assert.ok(
      caretRangeIncludes(deps["@napi-rs/keyring"], pins.napiRsKeyring.version),
      `@napi-rs/keyring ${deps["@napi-rs/keyring"]} must include ${pins.napiRsKeyring.version}`,
    );
    assert.ok(
      caretRangeIncludes(deps["better-sqlite3"], pins.betterSqlite3.version),
      `better-sqlite3 ${deps["better-sqlite3"]} must include ${pins.betterSqlite3.version}`,
    );
  });

  it("root package.json playwright matches service pin", () => {
    const rootPkg = readJson("package.json");
    assert.equal(
      rootPkg.devDependencies?.playwright ?? rootPkg.dependencies?.playwright,
      pins.playwright.version,
    );
  });

  it("shared dependency names declare one version across workspaces", () => {
    /** @type {Map<string, Map<string, string>>} */
    const byName = new Map();
    for (const abs of listWorkspacePackageJsonPaths()) {
      const pkg = JSON.parse(readFileSync(abs, "utf8"));
      const label = abs.slice(root.length + 1);
      for (const [name, version] of Object.entries(collectDeclaredDeps(pkg))) {
        if (name.startsWith("@collector/")) {
          continue;
        }
        const normalized = normalizeDeclaredVersion(version);
        if (!byName.has(name)) {
          byName.set(name, new Map());
        }
        byName.get(name).set(label, normalized);
      }
    }

    /** @type {string[]} */
    const drifts = [];
    for (const [name, locations] of byName) {
      if (locations.size < 2) {
        continue;
      }
      const versions = new Set(locations.values());
      if (versions.size === 1) {
        continue;
      }
      const detail = [...locations.entries()]
        .map(([loc, ver]) => `${loc}=${ver}`)
        .join(", ");
      drifts.push(`${name}: ${detail}`);
    }

    assert.equal(
      drifts.length,
      0,
      `workspace dependency version drift (align package.json files):\n  - ${drifts.join("\n  - ")}`,
    );
  });

  it("release version matches across package.json, tauri.conf, Cargo.toml", () => {
    const appVersion = readJson("package.json").version;
    const tauriVersion = readJson("src-tauri/tauri.conf.json").version;
    const cargoToml = readFileSync(join(root, "src-tauri/Cargo.toml"), "utf8");
    const cargoMatch = /^version\s*=\s*"([^"]+)"/m.exec(cargoToml);
    assert.ok(cargoMatch, 'Cargo.toml must declare version = "…"');
    assert.equal(tauriVersion, appVersion);
    assert.equal(cargoMatch[1], appVersion);
  });

  it("embedding model id and revision in core constants match pins", () => {
    const constants = readFileSync(
      join(root, "packages/core/src/embeddings/constants.ts"),
      "utf8",
    );
    const m = /EMBEDDING_MODEL_ID\s*=\s*\n\s*"([^"]+)"/.exec(constants);
    assert.ok(m, "EMBEDDING_MODEL_ID must be a string literal in constants.ts");
    assert.equal(m[1], pins.embeddingModel.id);
    const rev = /EMBEDDING_MODEL_REVISION\s*=\s*\n\s*"([^"]+)"/.exec(constants);
    assert.ok(rev, "EMBEDDING_MODEL_REVISION must be a string literal");
    assert.equal(rev[1], pins.embeddingModel.revision);
    const manifest = readFileSync(
      join(root, "packages/service/src/embeddings/embedding-model-manifest.ts"),
      "utf8",
    );
    const manifestRev = /EMBEDDING_MANIFEST_REVISION\s*=\s*\n\s*"([^"]+)"/.exec(manifest);
    assert.ok(manifestRev, "EMBEDDING_MANIFEST_REVISION must be a string literal");
    assert.equal(manifestRev[1], pins.embeddingModel.revision);
  });

  it("toolchain fetch scripts load host-toolchain-pins without hardcoded yt-dlp dates", () => {
    const calendarVersionRe = /\b20\d{2}\.\d{2}\.\d{2}\b/;
    const ensureYtdlp = readFileSync(
      join(root, "packages/service/scripts/ensure-host-ytdlp.mjs"),
      "utf8",
    );
    const ensureFfmpeg = readFileSync(
      join(root, "packages/service/scripts/ensure-host-ffmpeg.mjs"),
      "utf8",
    );
    const ensureChromium = readFileSync(
      join(root, "packages/service/scripts/ensure-host-chromium.mjs"),
      "utf8",
    );
    const prepareHost = readFileSync(
      join(root, "scripts/prepare-service-host-resources.sh"),
      "utf8",
    );

    assert.ok(
      !calendarVersionRe.test(ensureYtdlp),
      "ensure-host-ytdlp.mjs must not hardcode a YYYY.MM.DD release",
    );
    assert.ok(
      !calendarVersionRe.test(prepareHost),
      "prepare-service-host-resources.sh must not hardcode a YYYY.MM.DD release",
    );
    for (const [label, source] of [
      ["ensure-host-ytdlp.mjs", ensureYtdlp],
      ["ensure-host-ffmpeg.mjs", ensureFfmpeg],
      ["ensure-host-chromium.mjs", ensureChromium],
    ]) {
      assert.ok(
        source.includes("loadHostToolchainPins"),
        `${label} must load host-toolchain-pins`,
      );
    }
    assert.ok(
      prepareHost.includes("read_pin ytDlp version"),
      "prepare-service-host-resources.sh must read ytDlp version from pins",
    );
  });
});
