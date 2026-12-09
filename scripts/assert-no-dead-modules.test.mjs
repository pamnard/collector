/**
 * Guard: production modules and scripts stay reachable from real entrypoints.
 * Failures list files to delete or wire up (actionable only).
 *
 * Static string imports only (relative, @/, and workspace packages).
 * Not a full TypeScript resolver.
 *
 * Auto-picked by listNodeTestRunnerAbsPaths → npm test (no hardcode needed).
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  isTestFileName,
  listAllRepoTestFiles,
} from "./lib/test-file-discovery.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIP_DIR_NAMES = new Set([
  "node_modules",
  "dist",
  "target",
  ".git",
  "coverage",
  "ms-playwright",
]);

/** Manual ops CLIs documented in README — not wired into npm scripts. */
const ORPHAN_SCRIPT_ALLOWLIST = new Set([
  "scripts/migrate-vault-layout.mjs",
]);

// Multiline export/import ... from "…" (type barrels span lines).
const IMPORT_RE =
  /(?:import|export)(?:\s+type)?[\s\S]*?\sfrom\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|require\s*\(\s*["']([^"']+)["']\s*\)/g;

/** @param {string} abs */
function isSkippedDir(abs) {
  return SKIP_DIR_NAMES.has(abs.split(sep).pop() ?? "");
}

/**
 * @param {string} dir
 * @param {(abs: string) => boolean} pred
 * @param {string[]} [out]
 */
function walkFiles(dir, pred, out = []) {
  if (!existsSync(dir)) {
    return out;
  }
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) {
      if (!isSkippedDir(abs)) {
        walkFiles(abs, pred, out);
      }
      continue;
    }
    if (pred(abs)) {
      out.push(abs);
    }
  }
  return out;
}

/** @param {string} abs */
function rel(abs) {
  return relative(root, abs).split(sep).join("/");
}

/** @param {string} abs */
function readText(abs) {
  return readFileSync(abs, "utf8");
}

/** @param {string} base */
function resolveExisting(base) {
  const stripped = base.replace(/\.(js|mjs|cjs|ts|tsx)$/, "");
  const candidates = [
    base,
    stripped,
    `${stripped}.ts`,
    `${stripped}.tsx`,
    `${stripped}.js`,
    `${stripped}.mjs`,
    join(stripped, "index.ts"),
    join(stripped, "index.tsx"),
    join(stripped, "index.js"),
    join(stripped, "index.mjs"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/** @param {string} abs */
function mapDistPathToSrc(abs) {
  const path = rel(abs);
  const mapped = path.replace(
    /^packages\/([^/]+)\/dist\//,
    "packages/$1/src/",
  );
  if (mapped === path) {
    return abs;
  }
  return resolveExisting(join(root, mapped)) ?? abs;
}

/** @param {string} specifier @param {string} fromAbs */
function resolveImport(specifier, fromAbs) {
  if (specifier.startsWith("@collector/")) {
    const rest = specifier.slice("@collector/".length);
    const slash = rest.indexOf("/");
    const pkg = slash < 0 ? rest : rest.slice(0, slash);
    const sub = slash < 0 ? "" : rest.slice(slash + 1);
    const pkgRoot = join(root, "packages", pkg, "src");
    if (sub.length === 0) {
      return resolveExisting(join(pkgRoot, "index"));
    }
    return resolveExisting(join(pkgRoot, sub));
  }
  if (specifier.startsWith("@/")) {
    return resolveExisting(join(root, "src", specifier.slice(2)));
  }
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
    return null;
  }
  const resolved = resolveExisting(resolve(dirname(fromAbs), specifier));
  return resolved ? mapDistPathToSrc(resolved) : null;
}

/** @param {string} abs */
function extractImports(abs) {
  const source = readText(abs);
  /** @type {string[]} */
  const specs = [];
  for (const match of source.matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2] ?? match[3];
    if (spec) {
      specs.push(spec);
    }
  }
  return specs;
}

/** @returns {string[]} */
function listPackageEntryFiles() {
  /** @type {string[]} */
  const entries = [];
  const packagesDir = join(root, "packages");
  for (const name of readdirSync(packagesDir)) {
    const pkgJsonPath = join(packagesDir, name, "package.json");
    if (!existsSync(pkgJsonPath)) {
      continue;
    }
    const pkg = JSON.parse(readText(pkgJsonPath));
    const exportBlob = JSON.stringify(pkg.exports ?? {});
    for (const match of exportBlob.matchAll(
      /"@collector\/source"\s*:\s*"([^"]+)"/g,
    )) {
      const resolved = resolveExisting(join(packagesDir, name, match[1]));
      if (resolved) {
        entries.push(resolved);
      }
    }
    const candidates = [];
    if (typeof pkg.main === "string") {
      candidates.push(pkg.main);
    }
    if (typeof pkg.bin === "string") {
      candidates.push(pkg.bin);
    } else if (pkg.bin && typeof pkg.bin === "object") {
      candidates.push(...Object.values(pkg.bin));
    }
    for (const candidate of candidates) {
      if (typeof candidate !== "string") {
        continue;
      }
      if (candidate.includes("/dist/") || candidate.startsWith("./dist/")) {
        const asSrc = candidate
          .replace("/dist/", "/src/")
          .replace(/^\.\/dist\//, "./src/")
          .replace(/\.js$/, ".ts");
        const resolved = resolveExisting(join(packagesDir, name, asSrc));
        if (resolved) {
          entries.push(resolved);
        }
      }
    }
  }
  return [...new Set(entries)];
}

/** @returns {string[]} */
function listReferencedScripts() {
  /** @type {Set<string>} */
  const refs = new Set();
  const addRef = (raw) => {
    const cleaned = String(raw).replace(/^[`'"]|[`'"]$/g, "");
    if (!cleaned.startsWith("scripts/")) {
      return;
    }
    const abs = join(root, cleaned.split(/\s/)[0]);
    if (existsSync(abs) && statSync(abs).isFile()) {
      refs.add(abs);
    }
  };

  const rootPkg = JSON.parse(readText(join(root, "package.json")));
  for (const script of Object.values(rootPkg.scripts ?? {})) {
    for (const match of String(script).matchAll(
      /(?:node\s+)?(scripts\/[^\s"'`;]+)/g,
    )) {
      addRef(match[1]);
    }
  }

  for (const abs of walkFiles(join(root, ".github", "workflows"), (f) =>
    /\.ya?ml$/i.test(f),
  )) {
    for (const match of readText(abs).matchAll(/scripts\/[^\s"'`]+/g)) {
      addRef(match[0]);
    }
  }

  for (const abs of walkFiles(join(root, "scripts"), (f) =>
    /\.(mjs|sh)$/.test(f),
  )) {
    const text = readText(abs);
    for (const match of text.matchAll(/scripts\/[^\s"'`]+/g)) {
      addRef(match[0]);
    }
    for (const match of text.matchAll(
      /(?:from\s+|node\s+|bash\s+|sh\s+|\.\/)(\.?\.?\/?[A-Za-z0-9_./-]+\.(?:mjs|sh))/g,
    )) {
      const resolved = resolve(dirname(abs), match[1]);
      if (
        resolved.startsWith(join(root, "scripts")) &&
        existsSync(resolved) &&
        statSync(resolved).isFile()
      ) {
        refs.add(resolved);
      }
    }
  }

  for (const abs of walkFiles(join(root, "scripts"), (f) =>
    f.endsWith(".test.mjs"),
  )) {
    refs.add(abs);
  }

  return [...refs];
}

/**
 * @param {string[]} entryAbs
 * @returns {Set<string>}
 */
function buildReachable(entryAbs) {
  /** @type {Set<string>} */
  const reachable = new Set();
  /** @type {string[]} */
  const queue = [...entryAbs];
  while (queue.length > 0) {
    const current = queue.pop();
    if (!current || reachable.has(current)) {
      continue;
    }
    if (!existsSync(current)) {
      continue;
    }
    reachable.add(current);
    if (!/\.(ts|tsx|js|mjs)$/.test(current)) {
      continue;
    }
    for (const spec of extractImports(current)) {
      const resolved = resolveImport(spec, current);
      if (resolved) {
        queue.push(resolved);
      }
    }
  }
  return reachable;
}

/** @param {string} abs */
function isTestFile(abs) {
  return isTestFileName(abs.split(sep).pop() ?? "");
}

/**
 * Compile-time type contracts (*.assert.ts) — consumed by package `tsc`,
 * not by runtime test imports. Excluded from both prod and helper checks.
 * @param {string} abs
 */
function isCompileTimeAssert(abs) {
  return abs.endsWith(".assert.ts");
}

/** @param {string} abs */
function isTestHelper(abs) {
  const path = rel(abs);
  if (isCompileTimeAssert(abs)) {
    return false;
  }
  // Vitest RTL setup / shared support (also seeded from vitest.config setupFiles).
  if (path.startsWith("src/test/")) {
    return true;
  }
  if (path.includes("/testing/")) {
    return true;
  }
  if (/-test-harness\.ts$/.test(path)) {
    return true;
  }
  if (path.startsWith("src/dev/mock-")) {
    return true;
  }
  if (path.endsWith("offline-public-lookup.ts")) {
    return true;
  }
  return false;
}

/** @param {string} abs */
function isProductionModule(abs) {
  const path = rel(abs);
  if (!/\.(ts|tsx)$/.test(path) || path.endsWith(".d.ts")) {
    return false;
  }
  if (isTestFile(abs) || isTestHelper(abs) || isCompileTimeAssert(abs)) {
    return false;
  }
  return path.startsWith("src/") || /^packages\/[^/]+\/src\//.test(path);
}

describe("no dead modules or orphan scripts", () => {
  it("every production module is reachable from entrypoints", () => {
    const entries = [
      join(root, "src/main.tsx"),
      join(root, "vite.config.ts"),
      ...[...ORPHAN_SCRIPT_ALLOWLIST].map((p) => join(root, p)),
      ...listPackageEntryFiles(),
      ...listReferencedScripts().filter((f) => /\.(mjs|js|ts)$/.test(f)),
    ].filter((f) => existsSync(f));

    assert.ok(entries.length > 5, "expected multiple entrypoints");
    const reachable = buildReachable(entries);

    const production = walkFiles(join(root, "src"), isProductionModule).concat(
      walkFiles(join(root, "packages"), isProductionModule),
    );

    const dead = production
      .filter((abs) => !reachable.has(abs))
      .map(rel)
      .sort();

    assert.deepEqual(
      dead,
      [],
      `unreachable production modules (delete or wire from an entrypoint):\n  - ${dead.join("\n  - ")}`,
    );
  });

  it("test helpers are reachable from tests or product entrypoints", () => {
    // DevMock is selected from product client under MODE=test / VITE_DEV_MOCK,
    // so product entrypoints count alongside *.test.* as legitimate consumers.
    const helpers = walkFiles(join(root, "src"), isTestHelper).concat(
      walkFiles(join(root, "packages"), isTestHelper),
    );
    const tests = listAllRepoTestFiles(root).map((f) => f.absPath);
    /** @type {string[]} */
    const helperEntries = [
      ...tests,
      join(root, "src/main.tsx"),
      join(root, "vite.config.ts"),
      ...listPackageEntryFiles(),
    ];

    const vitestConfig = join(root, "vitest.config.ts");
    if (existsSync(vitestConfig)) {
      helperEntries.push(vitestConfig);
      const vitestSource = readText(vitestConfig);
      for (const block of vitestSource.matchAll(
        /setupFiles\s*:\s*\[([^\]]*)\]/g,
      )) {
        for (const str of block[1].matchAll(/["']([^"']+)["']/g)) {
          const abs = resolveExisting(join(root, str[1]));
          if (abs) {
            helperEntries.push(abs);
          }
        }
      }
    }

    const reachable = buildReachable(
      helperEntries.filter((f) => existsSync(f)),
    );
    const orphanHelpers = helpers
      .filter((abs) => !reachable.has(abs))
      .map(rel)
      .sort();
    assert.deepEqual(
      orphanHelpers,
      [],
      `test helpers not imported by any test or product entry:\n  - ${orphanHelpers.join("\n  - ")}`,
    );
  });

  it("scripts has no orphan mjs/sh outside package.json, CI, or script refs", () => {
    const referenced = new Set(listReferencedScripts().map(rel));
    const scripts = walkFiles(join(root, "scripts"), (abs) =>
      /\.(mjs|sh)$/.test(abs),
    );
    const orphans = scripts
      .map(rel)
      .filter((path) => !referenced.has(path) && !ORPHAN_SCRIPT_ALLOWLIST.has(path))
      .sort();
    assert.deepEqual(
      orphans,
      [],
      `orphan scripts (wire from package.json/CI/other scripts or delete):\n  - ${orphans.join("\n  - ")}`,
    );
  });

  it("COLLECTOR_WEB_VAULT does not reappear in source", () => {
    const hits = [];
    const scan = walkFiles(join(root, "src"), (f) =>
      /\.(ts|tsx|js|mjs)$/.test(f),
    )
      .concat(walkFiles(join(root, "packages"), (f) => /\.(ts|tsx|js|mjs)$/.test(f)))
      .concat([join(root, "vite.config.ts")].filter(existsSync));
    for (const abs of scan) {
      if (readText(abs).includes("COLLECTOR_WEB_VAULT")) {
        hits.push(rel(abs));
      }
    }
    assert.deepEqual(
      hits,
      [],
      `COLLECTOR_WEB_VAULT remnants:\n  - ${hits.join("\n  - ")}`,
    );
  });
});
