#!/usr/bin/env bash
# Local pre-release gate for the Tauri desktop product path.
#
# Usage:
#   npm run verify:release
#   ./scripts/verify-release.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Local smoke/dev exports must not leak into unit tests (CLI/MCP endpoint discovery).
unset COLLECTOR_DATA_DIR COLLECTOR_CONFIG_DIR COLLECTOR_SMOKE_DIR \
  COLLECTOR_SERVICE_BASE_URL COLLECTOR_SERVICE_HOST_TOKEN \
  APPIMAGE_EXTRACT_AND_RUN || true

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

step() {
  echo ""
  echo "==> $*"
}

# Optional Tauri updater signing key from ~/.tauri (local maintainers).
if [[ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" && -f "$HOME/.tauri/collector.key" ]]; then
  export TAURI_SIGNING_PRIVATE_KEY
  TAURI_SIGNING_PRIVATE_KEY="$(cat "$HOME/.tauri/collector.key")"
fi

step "typecheck"
npm run typecheck

step "unit tests"
npm test

step "Rust clippy"
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

step "Rust tests"
cargo test --manifest-path src-tauri/Cargo.toml

step "startup index smoke"
npm run test:startup

step "service host health smoke"
npm run test:service-host

step "service host lifecycle smoke"
npm run test:service-host-lifecycle

step "large empty-index smoke"
npm run test:large-empty-index

step "vault index rebuild smoke"
npm run test:vault-index

step "prepare packaged domain host resources"
npm run prepare:service-host
[[ -f src-tauri/resources/collector-service-host/cli.js ]] \
  || fail "packaged host missing cli.js"
[[ -f src-tauri/resources/collector-service-host/node || -f src-tauri/resources/collector-service-host/node.exe ]] \
  || fail "packaged host missing bundled node"

step "isolated packaged host smoke"
node scripts/packaged-host-isolation-smoke.mjs

if [[ "$(uname -s)" == "Linux" ]]; then
  step "check patchelf (required for AppImage GStreamer bundling)"
  command -v patchelf >/dev/null \
    || fail "patchelf not found on PATH (needed by linuxdeploy-plugin-gstreamer)"
fi

step "tauri build"
npm run tauri build

CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$ROOT/src-tauri/target}"
if [[ "$(uname -s)" == "Linux" ]]; then
  DEB="$(ls -1 "$CARGO_TARGET_DIR"/release/bundle/deb/Collector_*.deb 2>/dev/null | head -1 || true)"
  [[ -n "$DEB" ]] || fail "Linux .deb missing after tauri build (looked in $CARGO_TARGET_DIR/release/bundle/deb)"
  step "verify .deb packaging"
  bash scripts/verify-deb-packaging.sh "$DEB"
  APPIMAGE="$(ls -1 "$CARGO_TARGET_DIR"/release/bundle/appimage/Collector_*.AppImage 2>/dev/null | head -1 || true)"
  [[ -n "$APPIMAGE" ]] || fail "Linux .AppImage missing after tauri build (looked in $CARGO_TARGET_DIR/release/bundle/appimage)"
  step "verify .AppImage GStreamer packaging"
  bash scripts/verify-appimage-packaging.sh "$APPIMAGE"
fi

step "packaged Tauri release smoke"
node scripts/run-release-smoke.mjs

step "OK: verify:release passed (Tauri desktop path)"
