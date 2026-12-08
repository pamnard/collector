#!/usr/bin/env bash
# Dev launcher for Collector Tauri shell.
#
# Usage: npm run tauri:dev
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VITE_PORT=1420
MIN_NOFILE=4096

raise_nofile_limit() {
  if [[ "$(uname -s)" != "Linux" ]]; then
    return
  fi
  local current=""
  current="$(ulimit -n)"
  if (( current < MIN_NOFILE )); then
    ulimit -n "${MIN_NOFILE}" 2>/dev/null || {
      echo "warn: could not raise ulimit -n to ${MIN_NOFILE} (current: ${current})" >&2
      echo "warn: if tauri:dev panics with 'Too many open files', run: ulimit -n 4096" >&2
    }
  fi
}

ensure_vite_port_free() {
  local pids=""
  if command -v lsof >/dev/null 2>&1; then
    pids="$(lsof -ti:"${VITE_PORT}" 2>/dev/null || true)"
  elif command -v fuser >/dev/null 2>&1; then
    pids="$(fuser "${VITE_PORT}/tcp" 2>/dev/null || true)"
  fi
  if [[ -n "${pids}" ]]; then
    echo "FAIL: port ${VITE_PORT} is already in use (pids: ${pids})." >&2
    echo "Stop the other listener, then re-run npm run tauri:dev." >&2
    exit 1
  fi
}

echo "==> build workspace packages for domain host CLI"
npm run build:packages

raise_nofile_limit
ensure_vite_port_free

exec npx tauri dev --config src-tauri/tauri.conf.dev.json
