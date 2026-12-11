#!/usr/bin/env bash
# Build a self-contained Node domain host tree for Tauri packaging.
# Output: src-tauri/resources/collector-service-host/
#   {cli.js, collector-cli.js, collector-mcp.js, wrappers, node, node_modules/…}
# User-facing CLI/MCP reuse the same bundled Node.
#
# ABI: better-sqlite3 is rebuilt against the *bundled* Node + matching headers
# (not the system Node used for the rest of the monorepo).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Pins: scripts/host-toolchain-pins.json (single source of truth).
PINS_JSON="$ROOT/scripts/host-toolchain-pins.json"
if [[ ! -f "$PINS_JSON" ]]; then
  echo "FAIL: missing host toolchain pins at $PINS_JSON" >&2
  exit 1
fi
# Path segments as separate args so leaf keys may contain dots (e.g. linux-x64.tar.xz).
read_pin() {
  node -e 'const p=require(process.argv[1]); const segs=process.argv.slice(2); let v=p; for (const k of segs) v=v?.[k]; if (v==null || v==="") { process.stderr.write("missing pin "+segs.join(".")+"\n"); process.exit(1);} process.stdout.write(String(v));' "$PINS_JSON" "$@"
}
NODE_VERSION="${COLLECTOR_BUNDLED_NODE_VERSION:-$(read_pin node version)}"
BETTER_SQLITE3_VERSION="${COLLECTOR_BETTER_SQLITE3_VERSION:-$(read_pin betterSqlite3 version)}"
SHARP_VERSION="${COLLECTOR_SHARP_VERSION:-$(read_pin sharp version)}"
NAPI_RS_KEYRING_VERSION="${COLLECTOR_NAPI_RS_KEYRING_VERSION:-$(read_pin napiRsKeyring version)}"
# Static ffmpeg for video cover.webp extract (#267). Override to pin / skip fetch.
FFMPEG_STATIC_VERSION="${COLLECTOR_FFMPEG_STATIC_VERSION:-$(read_pin ffmpegStatic version)}"
# Standalone yt-dlp for YouTube extract (#317). Override to pin.
YT_DLP_VERSION="${COLLECTOR_YT_DLP_VERSION:-$(read_pin ytDlp version)}"

HOST_OUT="${COLLECTOR_HOST_OUT:-$ROOT/src-tauri/resources/collector-service-host}"
CACHE_ROOT="${COLLECTOR_NODE_CACHE:-$ROOT/.cache/collector-node/node-v${NODE_VERSION}}"
ESBUILD="$ROOT/node_modules/esbuild/bin/esbuild"

detect_platform_arch() {
  local os arch
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$os" in
    Linux)
      case "$arch" in
        x86_64) echo "linux-x64" ;;
        aarch64|arm64) echo "linux-arm64" ;;
        *) echo "FAIL: unsupported Linux arch: $arch" >&2; exit 1 ;;
      esac
      ;;
    Darwin)
      case "$arch" in
        x86_64) echo "darwin-x64" ;;
        arm64) echo "darwin-arm64" ;;
        *) echo "FAIL: unsupported Darwin arch: $arch" >&2; exit 1 ;;
      esac
      ;;
    MINGW*|MSYS*|CYGWIN*)
      case "$arch" in
        x86_64|amd64) echo "win-x64" ;;
        aarch64|arm64) echo "win-arm64" ;;
        *) echo "FAIL: unsupported Windows arch: $arch" >&2; exit 1 ;;
      esac
      ;;
    *)
      echo "FAIL: unsupported OS: $os" >&2
      exit 1
      ;;
  esac
}

PLATFORM_ARCH="$(detect_platform_arch)"
IS_WIN=0
NODE_BIN_NAME="node"
ARCHIVE_EXT="tar.xz"
case "$PLATFORM_ARCH" in
  win-*)
    IS_WIN=1
    NODE_BIN_NAME="node.exe"
    ARCHIVE_EXT="zip"
    ;;
esac

NODE_DIST_BASE="https://nodejs.org/dist/v${NODE_VERSION}"
NODE_ARCHIVE="node-v${NODE_VERSION}-${PLATFORM_ARCH}.${ARCHIVE_EXT}"
HEADERS_ARCHIVE="node-v${NODE_VERSION}-headers.tar.gz"
NODE_CACHE_DIR="$CACHE_ROOT/${PLATFORM_ARCH}"
HEADERS_DIR="$CACHE_ROOT/headers"
NODE_EXTRACT="$NODE_CACHE_DIR/extract"
HEADERS_EXTRACT="$HEADERS_DIR/extract"

mkdir -p "$CACHE_ROOT" "$NODE_CACHE_DIR" "$HEADERS_DIR"

download() {
  local url="$1"
  local dest="$2"
  if [[ -f "$dest" ]]; then
    return 0
  fi
  echo "==> download $url"
  curl -fsSL --retry 3 --retry-delay 2 -o "${dest}.partial" "$url"
  mv "${dest}.partial" "$dest"
}

echo "==> ensure bundled Node v${NODE_VERSION} (${PLATFORM_ARCH})"
download "${NODE_DIST_BASE}/${NODE_ARCHIVE}" "$NODE_CACHE_DIR/${NODE_ARCHIVE}"
download "${NODE_DIST_BASE}/${HEADERS_ARCHIVE}" "$HEADERS_DIR/${HEADERS_ARCHIVE}"
assert_sha256() {
  local file="$1"
  local expected="$2"
  local actual
  actual="$(sha256sum "$file" | awk '{print $1}')"
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: sha256 mismatch for $file" >&2
    echo "  got:      $actual" >&2
    echo "  expected: $expected" >&2
    exit 1
  fi
}
NODE_ARCHIVE_SHA_KEY="${PLATFORM_ARCH}.${ARCHIVE_EXT}"
assert_sha256 "$NODE_CACHE_DIR/${NODE_ARCHIVE}" "$(read_pin node sha256 "${NODE_ARCHIVE_SHA_KEY}")"
assert_sha256 "$HEADERS_DIR/${HEADERS_ARCHIVE}" "$(read_pin node sha256 headers.tar.gz)"

if [[ ! -x "$NODE_EXTRACT/bin/${NODE_BIN_NAME}" && ! -f "$NODE_EXTRACT/${NODE_BIN_NAME}" ]]; then
  rm -rf "$NODE_EXTRACT"
  mkdir -p "$NODE_EXTRACT"
  if [[ "$IS_WIN" -eq 1 ]]; then
    # Windows runners lack unzip; Git Bash tar is GNU and does not read .zip.
    # PowerShell Expand-Archive needs Win32 paths (cygpath).
    ARCHIVE_WIN="$(cygpath -w "$NODE_CACHE_DIR/${NODE_ARCHIVE}")"
    EXTRACT_WIN="$(cygpath -w "$NODE_EXTRACT")"
    powershell.exe -NoProfile -Command \
      "Expand-Archive -LiteralPath '${ARCHIVE_WIN}' -DestinationPath '${EXTRACT_WIN}' -Force"
    # zip layout: node-vVER-win-x64/node.exe
    INNER="$(find "$NODE_EXTRACT" -maxdepth 2 -name "$NODE_BIN_NAME" | head -1)"
    if [[ -z "$INNER" ]]; then
      echo "FAIL: node.exe missing in $NODE_ARCHIVE" >&2
      exit 1
    fi
  else
    tar -xJf "$NODE_CACHE_DIR/${NODE_ARCHIVE}" -C "$NODE_EXTRACT" --strip-components=1
  fi
fi

if [[ ! -d "$HEADERS_EXTRACT/include/node" ]]; then
  rm -rf "$HEADERS_EXTRACT"
  mkdir -p "$HEADERS_EXTRACT"
  tar -xzf "$HEADERS_DIR/${HEADERS_ARCHIVE}" -C "$HEADERS_EXTRACT" --strip-components=1
fi

if [[ "$IS_WIN" -eq 1 ]]; then
  BUNDLED_NODE="$(find "$NODE_EXTRACT" -maxdepth 2 -name "$NODE_BIN_NAME" | head -1)"
else
  BUNDLED_NODE="$NODE_EXTRACT/bin/node"
fi
if [[ ! -f "$BUNDLED_NODE" ]]; then
  echo "FAIL: bundled node binary missing at $BUNDLED_NODE" >&2
  exit 1
fi
chmod +x "$BUNDLED_NODE" 2>/dev/null || true

NODEDIR="$HEADERS_EXTRACT"
if [[ ! -d "$NODEDIR/include/node" ]]; then
  echo "FAIL: node headers missing under $NODEDIR/include/node" >&2
  exit 1
fi

echo "==> build workspace packages for host bundle"
npm run build --workspace @collector/shared
npm run build --workspace @collector/api
npm run build --workspace @collector/db
npm run build --workspace @collector/core
npm run build --workspace @collector/service
npm run build --workspace @collector/client
npm run build --workspace @collector/cli
npm run build --workspace @collector/mcp

HOST_CLI_SRC="$ROOT/packages/service/dist/host/cli.js"
USER_CLI_SRC="$ROOT/packages/cli/dist/main.js"
MCP_SRC="$ROOT/packages/mcp/dist/main.js"
if [[ ! -f "$HOST_CLI_SRC" ]]; then
  echo "FAIL: missing $HOST_CLI_SRC" >&2
  exit 1
fi
if [[ ! -f "$USER_CLI_SRC" ]]; then
  echo "FAIL: missing $USER_CLI_SRC" >&2
  exit 1
fi
if [[ ! -f "$MCP_SRC" ]]; then
  echo "FAIL: missing $MCP_SRC" >&2
  exit 1
fi
if [[ ! -x "$ESBUILD" && ! -f "$ESBUILD" ]]; then
  echo "FAIL: esbuild not found at $ESBUILD (npm install)" >&2
  exit 1
fi

rm -rf "$HOST_OUT"
mkdir -p "$HOST_OUT/node_modules"
: > "$HOST_OUT/.gitkeep"

# Native .node addons and onnxruntime stay outside the CJS bundle (loaded at runtime).
# Banner polyfills import.meta.url for packages that still read it at runtime (#441).
ESBUILD_BANNER='var import_meta_url = require("url").pathToFileURL(__filename).href;'
ESBUILD_EXTERNALS=(
  --external:better-sqlite3
  --external:sharp
  --external:@napi-rs/keyring
  --external:onnxruntime-node
  --external:playwright
  --external:playwright-core
  --external:*.node
  --banner:js="${ESBUILD_BANNER}"
  --define:import.meta.url=import_meta_url
)

echo "==> esbuild domain host → $HOST_OUT/cli.js"
"$ESBUILD" "$HOST_CLI_SRC" \
  --bundle \
  --platform=node \
  --format=cjs \
  --packages=bundle \
  "${ESBUILD_EXTERNALS[@]}" \
  --outfile="$HOST_OUT/cli.js"

WORKER_SRC="$ROOT/packages/service/dist/host/node-sql-worker.mjs"
if [[ ! -f "$WORKER_SRC" ]]; then
  echo "FAIL: missing SQLite worker at $WORKER_SRC" >&2
  exit 1
fi
cp -f "$WORKER_SRC" "$HOST_OUT/node-sql-worker.mjs"

echo "==> esbuild user CLI + MCP (#258) → $HOST_OUT/collector-{cli,mcp}.js"
"$ESBUILD" "$USER_CLI_SRC" \
  --bundle \
  --platform=node \
  --format=cjs \
  --packages=bundle \
  "${ESBUILD_EXTERNALS[@]}" \
  --outfile="$HOST_OUT/collector-cli.js"
"$ESBUILD" "$MCP_SRC" \
  --bundle \
  --platform=node \
  --format=cjs \
  --packages=bundle \
  "${ESBUILD_EXTERNALS[@]}" \
  --outfile="$HOST_OUT/collector-mcp.js"

# Thin wrappers: invoke bundled Node + JS (always ship unix + .cmd).
write_unix_wrapper() {
  local name="$1"
  local js="$2"
  cat >"$HOST_OUT/${name}" <<EOF
#!/bin/sh
DIR=\$(CDPATH= cd -- "\$(dirname "\$0")" && pwd)
NODE="\$DIR/node"
if [ -f "\$DIR/node.exe" ]; then
  NODE="\$DIR/node.exe"
fi
exec "\$NODE" "\$DIR/${js}" "\$@"
EOF
  chmod +x "$HOST_OUT/${name}"
}

write_cmd_wrapper() {
  local name="$1"
  local js="$2"
  cat >"$HOST_OUT/${name}.cmd" <<EOF
@echo off
"%~dp0node.exe" "%~dp0${js}" %*
EOF
}

write_unix_wrapper "collector-cli" "collector-cli.js"
write_unix_wrapper "collector-mcp" "collector-mcp.js"
write_cmd_wrapper "collector-cli" "collector-cli.js"
write_cmd_wrapper "collector-mcp" "collector-mcp.js"

cat >"$HOST_OUT/package.json" <<'EOF'
{
  "name": "collector-service-host",
  "private": true
}
EOF
cp -f "$BUNDLED_NODE" "$HOST_OUT/${NODE_BIN_NAME}"
chmod +x "$HOST_OUT/${NODE_BIN_NAME}" 2>/dev/null || true

echo "==> rebuild better-sqlite3@${BETTER_SQLITE3_VERSION} + sharp@${SHARP_VERSION} + @napi-rs/keyring@${NAPI_RS_KEYRING_VERSION} against bundled Node"
REBUILD_DIR="$CACHE_ROOT/native-modules-rebuild-${PLATFORM_ARCH}"
rm -rf "$REBUILD_DIR"
mkdir -p "$REBUILD_DIR"
cat >"$REBUILD_DIR/package.json" <<EOF
{
  "name": "collector-native-modules-rebuild",
  "private": true,
  "dependencies": {
    "better-sqlite3": "${BETTER_SQLITE3_VERSION}",
    "sharp": "${SHARP_VERSION}",
    "@napi-rs/keyring": "${NAPI_RS_KEYRING_VERSION}"
  }
}
EOF

# Use the tarball's npm under the bundled Node so install/gyp see that ABI.
BUNDLED_NPM="$NODE_EXTRACT/lib/node_modules/npm/bin/npm-cli.js"
if [[ ! -f "$BUNDLED_NPM" ]]; then
  # Windows layout: node_modules/npm next to node.exe
  BUNDLED_NPM="$(find "$NODE_EXTRACT" -path '*/npm/bin/npm-cli.js' | head -1 || true)"
fi
if [[ ! -f "$BUNDLED_NPM" ]]; then
  echo "FAIL: bundled npm-cli.js not found under $NODE_EXTRACT" >&2
  exit 1
fi

case "$PLATFORM_ARCH" in
  *-x64) NPM_ARCH="x64" ;;
  *-arm64) NPM_ARCH="arm64" ;;
  *)
    echo "FAIL: cannot map $PLATFORM_ARCH to npm_config_arch" >&2
    exit 1
    ;;
esac
case "$PLATFORM_ARCH" in
  linux-*) NPM_PLATFORM="linux" ;;
  win-*) NPM_PLATFORM="win32" ;;
  darwin-*) NPM_PLATFORM="darwin" ;;
  *)
    echo "FAIL: cannot map $PLATFORM_ARCH to npm_config_platform" >&2
    exit 1
    ;;
esac

(
  cd "$REBUILD_DIR"
  # Prefer official prebuilds for NODE_VERSION (no MSVC/node-gyp on Windows CI).
  # Fall back to headers + source only if prebuild is missing.
  export PATH="$(dirname "$BUNDLED_NODE"):$PATH"
  export npm_config_target="$NODE_VERSION"
  export npm_config_runtime="node"
  export npm_config_arch="$NPM_ARCH"
  export npm_config_platform="$NPM_PLATFORM"
  export npm_config_disturl="https://nodejs.org/dist"
  unset npm_config_build_from_source || true
  if ! "$BUNDLED_NODE" "$BUNDLED_NPM" install --ignore-scripts=false; then
    echo "==> prebuild install failed; retrying with nodedir + build-from-source"
    export npm_config_nodedir="$NODEDIR"
    export npm_config_build_from_source="true"
    "$BUNDLED_NODE" "$BUNDLED_NPM" install --ignore-scripts=false
  fi
)

if [[ ! -d "$REBUILD_DIR/node_modules/better-sqlite3" ]]; then
  echo "FAIL: better-sqlite3 missing after rebuild in $REBUILD_DIR" >&2
  exit 1
fi
if [[ ! -d "$REBUILD_DIR/node_modules/sharp" ]]; then
  echo "FAIL: sharp missing after rebuild in $REBUILD_DIR" >&2
  exit 1
fi
# Copy full runtime node_modules (better-sqlite3 + sharp + deps like bindings).
# Drop native build intermediates to shrink the tree.
find "$REBUILD_DIR/node_modules" -type d \( -name obj.target -o -name .deps \) -prune -exec rm -rf {} + 2>/dev/null || true
rm -rf "$REBUILD_DIR/node_modules/better-sqlite3/deps" \
  "$REBUILD_DIR/node_modules/better-sqlite3/src" \
  "$REBUILD_DIR/node_modules/better-sqlite3/test" \
  2>/dev/null || true

rm -rf "$HOST_OUT/node_modules"
cp -a "$REBUILD_DIR/node_modules" "$HOST_OUT/node_modules"

echo "==> ship onnxruntime-node for embeddings (#413), pruned to ${PLATFORM_ARCH}"
ONNX_SRC="$ROOT/node_modules/onnxruntime-node"
ONNX_COMMON_SRC="$ROOT/node_modules/onnxruntime-common"
if [[ ! -d "$ONNX_SRC" ]]; then
  echo "FAIL: onnxruntime-node missing at $ONNX_SRC (npm install)" >&2
  exit 1
fi
if [[ ! -d "$ONNX_COMMON_SRC" ]]; then
  echo "FAIL: onnxruntime-common missing at $ONNX_COMMON_SRC (npm install)" >&2
  exit 1
fi
rm -rf "$HOST_OUT/node_modules/onnxruntime-node" "$HOST_OUT/node_modules/onnxruntime-common"
cp -a "$ONNX_SRC" "$HOST_OUT/node_modules/onnxruntime-node"
cp -a "$ONNX_COMMON_SRC" "$HOST_OUT/node_modules/onnxruntime-common"
# Drop foreign ABI trees and GPU provider blobs (CPU host only).
case "$PLATFORM_ARCH" in
  linux-x64) ONNX_KEEP="linux/x64" ;;
  linux-arm64) ONNX_KEEP="linux/arm64" ;;
  darwin-x64) ONNX_KEEP="darwin/x64" ;;
  darwin-arm64) ONNX_KEEP="darwin/arm64" ;;
  win-x64) ONNX_KEEP="win32/x64" ;;
  win-arm64) ONNX_KEEP="win32/arm64" ;;
  *)
    echo "FAIL: no onnxruntime prune mapping for $PLATFORM_ARCH" >&2
    exit 1
    ;;
esac
ONNX_NAPI="$HOST_OUT/node_modules/onnxruntime-node/bin/napi-v6"
if [[ -d "$ONNX_NAPI" ]]; then
  find "$ONNX_NAPI" -mindepth 2 -maxdepth 2 -type d ! -path "$ONNX_NAPI/$ONNX_KEEP" -exec rm -rf {} +
  find "$ONNX_NAPI" -mindepth 1 -maxdepth 1 -type d ! -name "$(dirname "$ONNX_KEEP")" -exec rm -rf {} +
  find "$ONNX_NAPI/$ONNX_KEEP" -maxdepth 1 -type f \( -name '*cuda*' -o -name '*tensorrt*' \) -delete 2>/dev/null || true
fi

echo "==> publish ffmpeg-static@${FFMPEG_STATIC_VERSION} + yt-dlp@${YT_DLP_VERSION} → $HOST_OUT/bin (#267 / #317)"
FFMPEG_BIN_NAME="ffmpeg"
YT_DLP_BIN_NAME="yt-dlp"
if [[ "$IS_WIN" -eq 1 ]]; then
  FFMPEG_BIN_NAME="ffmpeg.exe"
  YT_DLP_BIN_NAME="yt-dlp.exe"
fi
COLLECTOR_FFMPEG_STATIC_VERSION="$FFMPEG_STATIC_VERSION" \
  node "$ROOT/packages/service/scripts/ensure-host-ffmpeg.mjs"
COLLECTOR_YT_DLP_VERSION="$YT_DLP_VERSION" \
  node "$ROOT/packages/service/scripts/ensure-host-ytdlp.mjs"
SERVICE_HOST_BIN="$ROOT/packages/service/dist/host/bin"
mkdir -p "$HOST_OUT/bin"
cp -f "$SERVICE_HOST_BIN/${FFMPEG_BIN_NAME}" "$HOST_OUT/bin/${FFMPEG_BIN_NAME}"
cp -f "$SERVICE_HOST_BIN/${YT_DLP_BIN_NAME}" "$HOST_OUT/bin/${YT_DLP_BIN_NAME}"
chmod +x "$HOST_OUT/bin/${FFMPEG_BIN_NAME}" "$HOST_OUT/bin/${YT_DLP_BIN_NAME}" 2>/dev/null || true
if [[ ! -f "$HOST_OUT/bin/${FFMPEG_BIN_NAME}" ]]; then
  echo "FAIL: missing bundled ffmpeg at $HOST_OUT/bin/${FFMPEG_BIN_NAME}" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/bin/${YT_DLP_BIN_NAME}" ]]; then
  echo "FAIL: missing bundled yt-dlp at $HOST_OUT/bin/${YT_DLP_BIN_NAME}" >&2
  exit 1
fi

echo "==> ship playwright + playwright-core for htmlToPdf createRequire (#304)"
# Resolve from @collector/service (nested or hoisted). Version must match pin —
# same source ensure-host-chromium uses.
# createRequire(service/package.json) — not require.resolve({paths:[MSYS]}) —
# Windows GitHub runners feed MSYS paths into Node and break {paths:[...]}.
PLAYWRIGHT_SRC="$(
  node -e "const {createRequire}=require('module');const {dirname,join}=require('path');const r=createRequire(join(process.cwd(),'packages','service','package.json'));process.stdout.write(dirname(r.resolve('playwright/package.json')))"
)"
PLAYWRIGHT_CORE_SRC="$(
  node -e "const {createRequire}=require('module');const {dirname,join}=require('path');const r=createRequire(join(process.cwd(),'packages','service','package.json'));process.stdout.write(dirname(r.resolve('playwright-core/package.json')))"
)"
PLAYWRIGHT_RESOLVED="$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).version)" "$PLAYWRIGHT_SRC/package.json")"
PLAYWRIGHT_CORE_RESOLVED="$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).version)" "$PLAYWRIGHT_CORE_SRC/package.json")"
PLAYWRIGHT_PIN="$(read_pin playwright version)"
if [[ "$PLAYWRIGHT_RESOLVED" != "$PLAYWRIGHT_PIN" ]]; then
  echo "FAIL: playwright resolved $PLAYWRIGHT_RESOLVED != pin $PLAYWRIGHT_PIN" >&2
  exit 1
fi
if [[ "$PLAYWRIGHT_CORE_RESOLVED" != "$PLAYWRIGHT_RESOLVED" ]]; then
  echo "FAIL: playwright-core $PLAYWRIGHT_CORE_RESOLVED != playwright $PLAYWRIGHT_RESOLVED" >&2
  exit 1
fi
if [[ ! -d "$PLAYWRIGHT_SRC" || ! -d "$PLAYWRIGHT_CORE_SRC" ]]; then
  echo "FAIL: playwright / playwright-core unresolved for @collector/service" >&2
  exit 1
fi
rm -rf "$HOST_OUT/node_modules/playwright" "$HOST_OUT/node_modules/playwright-core"
cp -a "$PLAYWRIGHT_SRC" "$HOST_OUT/node_modules/playwright"
cp -a "$PLAYWRIGHT_CORE_SRC" "$HOST_OUT/node_modules/playwright-core"

echo "==> publish Playwright Chromium → $HOST_OUT/ms-playwright (#304)"
# Shared ensure with packages/service/scripts/ensure-host-chromium.mjs (service build).
SERVICE_MS_PLAYWRIGHT="$ROOT/packages/service/dist/host/ms-playwright"
node "$ROOT/packages/service/scripts/ensure-host-chromium.mjs"
if [[ ! -d "$SERVICE_MS_PLAYWRIGHT" ]]; then
  echo "FAIL: missing service ms-playwright at $SERVICE_MS_PLAYWRIGHT" >&2
  exit 1
fi
rm -rf "$HOST_OUT/ms-playwright"
cp -a "$SERVICE_MS_PLAYWRIGHT" "$HOST_OUT/ms-playwright"
# Resolve Chromium via packaged createRequire(cli.js) — same path htmlToPdf uses at runtime.
HOST_CHROME="$(
  cd "$HOST_OUT"
  PLAYWRIGHT_BROWSERS_PATH="$HOST_OUT/ms-playwright" \
    "./${NODE_BIN_NAME}" -e "const {createRequire}=require('module'); const {pathToFileURL}=require('url'); const r=createRequire(pathToFileURL(require('path').resolve('cli.js')).href); const {chromium}=r('playwright'); process.stdout.write(chromium.executablePath())"
)"
if [[ ! -f "$HOST_CHROME" ]]; then
  echo "FAIL: missing bundled Chromium at $HOST_CHROME" >&2
  exit 1
fi
echo "    chromium: $HOST_CHROME"

echo "==> ship print assets (Golos Text, KaTeX, Mermaid) for htmlToPdf (#304)"
for pkg in "@fontsource/golos-text" "katex" "mermaid"; do
  SRC=""
  for candidate in \
    "$ROOT/packages/service/node_modules/$pkg" \
    "$ROOT/node_modules/$pkg"; do
    if [[ -d "$candidate" ]]; then
      SRC="$candidate"
      break
    fi
  done
  if [[ -z "$SRC" ]]; then
    echo "FAIL: print asset package missing: $pkg" >&2
    exit 1
  fi
  DEST="$HOST_OUT/node_modules/$pkg"
  mkdir -p "$(dirname "$DEST")"
  rm -rf "$DEST"
  cp -a "$SRC" "$DEST"
done
if [[ ! -f "$HOST_OUT/node_modules/mermaid/dist/mermaid.min.js" ]]; then
  echo "FAIL: missing mermaid.min.js under packaged host" >&2
  exit 1
fi

echo "==> ABI probe: open :memory: DB + sharp with bundled Node"
(
  cd "$HOST_OUT"
  "./${NODE_BIN_NAME}" -e "require('better-sqlite3')(':memory:'); console.log('better-sqlite3 ok')"
  "./${NODE_BIN_NAME}" -e "require('sharp'); console.log('sharp ok')"
  "./${NODE_BIN_NAME}" -e "require('@napi-rs/keyring'); console.log('keyring ok')"
  "./${NODE_BIN_NAME}" -e "require('playwright'); console.log('playwright ok')"
  "./${NODE_BIN_NAME}" -e "require('onnxruntime-node'); console.log('onnxruntime-node ok')"
  "./${NODE_BIN_NAME}" -e "require('@fontsource/golos-text/package.json'); require('katex/package.json'); require('mermaid/package.json'); console.log('print assets ok')"
  "./bin/${FFMPEG_BIN_NAME}" -version | head -1
  "./bin/${YT_DLP_BIN_NAME}" --version | head -1
)

echo "==> smoke: bundled host --help"
(
  cd "$HOST_OUT"
  "./${NODE_BIN_NAME}" ./cli.js 2>&1 | head -5 || true
)

echo "==> smoke: bundled host serve READY + shutdown"
SMOKE_DATA="$(mktemp -d "${TMPDIR:-/tmp}/collector-host-bundle-smoke.XXXXXX")"
(
  set -euo pipefail
  cd "$HOST_OUT"
  "./${NODE_BIN_NAME}" ./cli.js serve \
    --data-dir "$SMOKE_DATA" \
    --config-dir "$SMOKE_DATA/config" \
    --port 0 >"$SMOKE_DATA/out.log" 2>"$SMOKE_DATA/err.log" &
  smoke_pid=$!
  # On Windows/MSYS `$!` may not track the real Node PID; prefer lock.service_pid.
  read_lock_service_pid() {
    if [[ ! -f "$SMOKE_DATA/collector-service.lock" ]]; then
      echo ""
      return 0
    fi
    # Windows lock files are CRLF — do not require end-of-line after the pid.
    node -e '
const fs = require("fs");
const text = fs.readFileSync(process.argv[1], "utf8");
const m = /^service_pid=(\d+)/m.exec(text);
process.stdout.write(m ? m[1] : "");
' "$SMOKE_DATA/collector-service.lock"
  }
  kill_host_pid() {
    local signal="$1"
    local pid=""
    pid="$(read_lock_service_pid)"
    if [[ -z "$pid" ]]; then
      pid="$smoke_pid"
    fi
    if [[ -z "$pid" ]]; then
      return 0
    fi
    case "$(uname -s)" in
      MINGW*|MSYS*|CYGWIN*)
        # Git Bash kill often does not stop native Windows Node; use taskkill.
        taskkill //PID "$pid" //T //F >/dev/null 2>&1 || true
        ;;
      *)
        kill "-${signal}" "$pid" 2>/dev/null || true
        ;;
    esac
  }
  host_alive() {
    local pid=""
    pid="$(read_lock_service_pid)"
    if [[ -n "$pid" ]]; then
      case "$(uname -s)" in
        MINGW*|MSYS*|CYGWIN*)
          if tasklist //FI "PID eq $pid" 2>/dev/null | grep -q "$pid"; then
            return 0
          fi
          ;;
        *)
          if kill -0 "$pid" 2>/dev/null; then
            return 0
          fi
          ;;
      esac
    fi
    if kill -0 "$smoke_pid" 2>/dev/null; then
      return 0
    fi
    return 1
  }
  cleanup_smoke() {
    if host_alive; then
      kill_host_pid TERM
      sleep 0.5
      kill_host_pid KILL
    fi
    rm -rf "$SMOKE_DATA"
  }
  trap cleanup_smoke EXIT
  for _ in $(seq 1 80); do
    if grep -q 'COLLECTOR_SERVICE_READY ' "$SMOKE_DATA/out.log" 2>/dev/null; then
      break
    fi
    if ! host_alive; then
      echo "FAIL: packaged host exited before READY" >&2
      cat "$SMOKE_DATA/err.log" >&2 || true
      exit 1
    fi
    sleep 0.1
  done
  if ! grep -q 'COLLECTOR_SERVICE_READY ' "$SMOKE_DATA/out.log"; then
    echo "FAIL: packaged host READY timeout" >&2
    cat "$SMOKE_DATA/err.log" >&2 || true
    exit 1
  fi
  ready_line="$(grep 'COLLECTOR_SERVICE_READY ' "$SMOKE_DATA/out.log" | head -1)"
  if ! grep -q 'wsEventsUrl' <<<"$ready_line"; then
    echo "FAIL: packaged READY missing wsEventsUrl: $ready_line" >&2
    exit 1
  fi
  token="$(tr -d '\n' < "$SMOKE_DATA/collector-service.host-token")"
  base_url="$(
    node -e 'const l=process.argv[1]; const j=JSON.parse(l.slice(l.indexOf("{"))); process.stdout.write(j.baseUrl)' \
      "$ready_line"
  )"
  code="$(curl -s -o "$SMOKE_DATA/shutdown.json" -w "%{http_code}" \
    -X POST -H "Authorization: Bearer ${token}" -H "Connection: close" \
    "${base_url}/api/shutdown")"
  if [[ "$code" != "200" ]]; then
    echo "FAIL: packaged /api/shutdown HTTP $code" >&2
    cat "$SMOKE_DATA/shutdown.json" >&2 || true
    exit 1
  fi
  # Success = lock released (sole-writer contract). Do not trust bash $! alone.
  for _ in $(seq 1 80); do
    if [[ ! -f "$SMOKE_DATA/collector-service.lock" ]]; then
      break
    fi
    sleep 0.1
  done
  if [[ -f "$SMOKE_DATA/collector-service.lock" ]]; then
    kill_host_pid TERM
    for _ in $(seq 1 50); do
      if [[ ! -f "$SMOKE_DATA/collector-service.lock" ]]; then
        break
      fi
      sleep 0.1
    done
  fi
  if [[ -f "$SMOKE_DATA/collector-service.lock" ]]; then
    if host_alive; then
      echo "FAIL: packaged host still alive; lock not released" >&2
      cat "$SMOKE_DATA/err.log" >&2 || true
      exit 1
    fi
    # Hard-stop paths (esp. Windows taskkill) can skip process "exit" hooks.
    echo "WARN: removing stale collector-service.lock after host process exited" >&2
    rm -f "$SMOKE_DATA/collector-service.lock"
  fi
  trap - EXIT
  rm -rf "$SMOKE_DATA"
  echo "    packaged host READY → shutdown OK"
)

echo "==> smoke: packaged CLI/MCP entrypoints (#258)"
(
  cd "$HOST_OUT"
  set +e
  out_cli="$("./${NODE_BIN_NAME}" ./collector-cli.js 2>&1)"
  code_cli=$?
  out_mcp="$("./${NODE_BIN_NAME}" ./collector-mcp.js 2>&1)"
  code_mcp=$?
  set -e
  echo "$out_cli" | head -3
  echo "$out_mcp" | head -3
  if [[ "$code_cli" -eq 0 ]]; then
    echo "FAIL: collector-cli.js without endpoint should be non-zero" >&2
    exit 1
  fi
  if ! grep -qE 'Usage: collector-cli|Host endpoint required|Service endpoint required|base-url|data-dir|COLLECTOR_SERVICE' <<<"$out_cli"; then
    echo "FAIL: collector-cli.js missing usage/endpoint message" >&2
    echo "$out_cli" >&2
    exit 1
  fi
  if [[ "$code_mcp" -eq 0 ]]; then
    echo "FAIL: collector-mcp.js without endpoint should be non-zero" >&2
    exit 1
  fi
  if ! grep -qE 'Host endpoint required|Service endpoint required|base-url|data-dir|COLLECTOR_SERVICE' <<<"$out_mcp"; then
    echo "FAIL: collector-mcp.js missing endpoint message" >&2
    echo "$out_mcp" >&2
    exit 1
  fi
)

echo "==> smoke: collector-mcp.js standalone (no node_modules / sharp)"
(
  ISOLATED="$(mktemp -d "${TMPDIR:-/tmp}/collector-mcp-isolated.XXXXXX")"
  cleanup_isolated() { rm -rf "$ISOLATED"; }
  trap cleanup_isolated EXIT
  cp -f "$HOST_OUT/${NODE_BIN_NAME}" "$ISOLATED/${NODE_BIN_NAME}"
  cp -f "$HOST_OUT/collector-mcp.js" "$ISOLATED/collector-mcp.js"
  chmod +x "$ISOLATED/${NODE_BIN_NAME}" 2>/dev/null || true
  set +e
  out_iso="$("$ISOLATED/${NODE_BIN_NAME}" "$ISOLATED/collector-mcp.js" 2>&1)"
  code_iso=$?
  set -e
  if [[ "$code_iso" -eq 0 ]]; then
    echo "FAIL: isolated collector-mcp.js without endpoint should be non-zero" >&2
    exit 1
  fi
  if grep -qiE 'Cannot find module .*sharp|Cannot find module .*(better-sqlite3|playwright)' <<<"$out_iso"; then
    echo "FAIL: collector-mcp.js must not require native modules outside the bundle" >&2
    echo "$out_iso" >&2
    exit 1
  fi
  if ! grep -qE 'Host endpoint required|Service endpoint required|base-url|data-dir|COLLECTOR_SERVICE' <<<"$out_iso"; then
    echo "FAIL: isolated collector-mcp.js missing endpoint message" >&2
    echo "$out_iso" >&2
    exit 1
  fi
  echo "    isolated collector-mcp.js OK (no sharp)"
)

if [[ ! -f "$HOST_OUT/cli.js" ]]; then
  echo "FAIL: missing $HOST_OUT/cli.js" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/collector-cli.js" ]]; then
  echo "FAIL: missing $HOST_OUT/collector-cli.js (#258)" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/collector-mcp.js" ]]; then
  echo "FAIL: missing $HOST_OUT/collector-mcp.js (#258)" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/collector-cli" || ! -f "$HOST_OUT/collector-mcp" ]]; then
  echo "FAIL: missing unix wrappers collector-cli / collector-mcp (#258)" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/collector-cli.cmd" || ! -f "$HOST_OUT/collector-mcp.cmd" ]]; then
  echo "FAIL: missing Windows .cmd wrappers (#258)" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/${NODE_BIN_NAME}" ]]; then
  echo "FAIL: missing $HOST_OUT/${NODE_BIN_NAME}" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/node_modules/better-sqlite3" ]]; then
  echo "FAIL: missing better-sqlite3 under $HOST_OUT" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/node_modules/sharp" ]]; then
  echo "FAIL: missing sharp under $HOST_OUT" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/node_modules/@napi-rs/keyring" ]]; then
  echo "FAIL: missing @napi-rs/keyring under $HOST_OUT" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/node_modules/onnxruntime-node" ]]; then
  echo "FAIL: missing onnxruntime-node under $HOST_OUT" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/node_modules/playwright" || ! -d "$HOST_OUT/node_modules/playwright-core" ]]; then
  echo "FAIL: missing playwright / playwright-core under $HOST_OUT (#304)" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/node_modules/@fontsource/golos-text" ]]; then
  echo "FAIL: missing @fontsource/golos-text under $HOST_OUT/node_modules" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/node_modules/katex" ]]; then
  echo "FAIL: missing katex under $HOST_OUT/node_modules" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/node_modules/mermaid/dist/mermaid.min.js" ]]; then
  echo "FAIL: missing mermaid.min.js under $HOST_OUT/node_modules" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/node-sql-worker.mjs" ]]; then
  echo "FAIL: missing node-sql-worker.mjs next to cli.js" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/bin/${FFMPEG_BIN_NAME}" ]]; then
  echo "FAIL: missing ffmpeg under $HOST_OUT/bin" >&2
  exit 1
fi
if [[ ! -f "$HOST_OUT/bin/${YT_DLP_BIN_NAME}" ]]; then
  echo "FAIL: missing yt-dlp under $HOST_OUT/bin" >&2
  exit 1
fi
if [[ ! -d "$HOST_OUT/ms-playwright" || ! -f "$HOST_CHROME" ]]; then
  echo "FAIL: missing Chromium under $HOST_OUT/ms-playwright (#304)" >&2
  exit 1
fi

echo "OK: prepared service host resources at $HOST_OUT"
