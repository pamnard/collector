#!/usr/bin/env bash
# Verify a Collector .deb does not ship maintainer scripts that delete user data.
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 path/to/Collector_*.deb" >&2
  exit 1
fi

DEB="$1"
if [[ ! -f "$DEB" ]]; then
  echo "File not found: $DEB" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

dpkg-deb -e "$DEB" "$TMP/control"

for script in preinst postinst prerm postrm; do
  if [[ -f "$TMP/control/$script" ]]; then
    echo "FAIL: unexpected maintainer script $script (must not delete user data)" >&2
    cat "$TMP/control/$script" >&2
    exit 1
  fi
done

if dpkg-deb -c "$DEB" | grep -qE '\.(local/share|Library/Application Support|AppData)'; then
  echo "FAIL: .deb must not bundle user data paths" >&2
  exit 1
fi

# Avoid `dpkg-deb | grep -q` under `pipefail`: early grep exit SIGPIPEs dpkg-deb.
deb_contents="$(dpkg-deb -c "$DEB")"
if ! grep -q 'collector-service-host/cli.js' <<<"$deb_contents"; then
  echo "FAIL: .deb missing packaged domain host cli.js (collector-service-host)" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node-sql-worker.mjs' <<<"$deb_contents"; then
  echo "FAIL: .deb missing node-sql-worker.mjs next to cli.js" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node-sharp-worker.mjs' <<<"$deb_contents"; then
  echo "FAIL: .deb missing node-sharp-worker.mjs next to cli.js" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/host_os_native.node' <<<"$deb_contents"; then
  echo "FAIL: .deb missing host_os_native.node next to cli.js" >&2
  exit 1
fi
if ! grep -qE 'collector-service-host/(node|node\.exe)' <<<"$deb_contents"; then
  echo "FAIL: .deb missing bundled Node under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/better-sqlite3' <<<"$deb_contents"; then
  echo "FAIL: .deb missing better-sqlite3 under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/sharp' <<<"$deb_contents"; then
  echo "FAIL: .deb missing sharp under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/@napi-rs/keyring' <<<"$deb_contents"; then
  echo "FAIL: .deb missing @napi-rs/keyring under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/onnxruntime-node' <<<"$deb_contents"; then
  echo "FAIL: .deb missing onnxruntime-node under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/playwright/' <<<"$deb_contents"; then
  echo "FAIL: .deb missing playwright under collector-service-host/node_modules/" >&2
  exit 1
fi
if ! grep -qE 'collector-service-host/bin/(ffmpeg|ffmpeg\.exe)' <<<"$deb_contents"; then
  echo "FAIL: .deb missing bundled ffmpeg under collector-service-host/bin/" >&2
  exit 1
fi
if ! grep -qE 'collector-service-host/bin/(yt-dlp|yt-dlp\.exe)' <<<"$deb_contents"; then
  echo "FAIL: .deb missing bundled yt-dlp under collector-service-host/bin/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/ms-playwright' <<<"$deb_contents"; then
  echo "FAIL: .deb missing Chromium under collector-service-host/ms-playwright" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/@fontsource/golos-text' <<<"$deb_contents"; then
  echo "FAIL: .deb missing @fontsource/golos-text under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/katex' <<<"$deb_contents"; then
  echo "FAIL: .deb missing katex under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/node_modules/mermaid/dist/mermaid.min.js' <<<"$deb_contents"; then
  echo "FAIL: .deb missing mermaid.min.js under collector-service-host/" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/collector-cli.js' <<<"$deb_contents"; then
  echo "FAIL: .deb missing collector-cli.js" >&2
  exit 1
fi
if ! grep -q 'collector-service-host/collector-mcp.js' <<<"$deb_contents"; then
  echo "FAIL: .deb missing collector-mcp.js" >&2
  exit 1
fi
if ! grep -qE 'collector-service-host/collector-cli$' <<<"$deb_contents"; then
  echo "FAIL: .deb missing collector-cli wrapper" >&2
  exit 1
fi
if ! grep -qE 'collector-service-host/collector-mcp$' <<<"$deb_contents"; then
  echo "FAIL: .deb missing collector-mcp wrapper" >&2
  exit 1
fi

DEPENDS="$(awk -F': ' '/^Depends:/{print $2}' "$TMP/control/control")"
for required in libwebkit2gtk-4.1-0 gstreamer1.0-plugins-good gstreamer1.0-libav; do
  if ! grep -Fq "$required" <<<"$DEPENDS"; then
    echo "FAIL: .deb Depends missing $required (got: $DEPENDS)" >&2
    exit 1
  fi
done

echo "OK: $DEB — no maintainer scripts, no bundled user data, packaged host present, GStreamer Depends ok"
