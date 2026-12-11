#!/usr/bin/env bash
# Verify a Collector AppImage ships GStreamer media plugins for WebKit playback.
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 path/to/Collector_*.AppImage" >&2
  exit 1
fi

APPIMAGE="$1"
if [[ ! -f "$APPIMAGE" ]]; then
  echo "File not found: $APPIMAGE" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# AppImage offset may vary; extract via --appimage-extract when possible.
chmod +x "$APPIMAGE"
(
  cd "$TMP"
  APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGE" --appimage-extract >/dev/null
)

APPDIR="$TMP/squashfs-root"
if [[ ! -d "$APPDIR" ]]; then
  echo "FAIL: AppImage extract did not produce squashfs-root" >&2
  exit 1
fi

HOOK="$APPDIR/apprun-hooks/linuxdeploy-plugin-gstreamer.sh"
if [[ ! -f "$HOOK" ]]; then
  echo "FAIL: missing apprun-hooks/linuxdeploy-plugin-gstreamer.sh" >&2
  exit 1
fi

PLUGIN_DIR="$APPDIR/usr/lib/gstreamer-1.0"
if [[ ! -d "$PLUGIN_DIR" ]]; then
  echo "FAIL: missing usr/lib/gstreamer-1.0 plugin directory" >&2
  exit 1
fi

required_plugins=(
  libgstautodetect.so
  libgstplayback.so
  libgstisomp4.so
  libgstmatroska.so
  libgstlibav.so
)
for plugin in "${required_plugins[@]}"; do
  if [[ ! -f "$PLUGIN_DIR/$plugin" ]]; then
    echo "FAIL: missing GStreamer plugin $plugin under usr/lib/gstreamer-1.0" >&2
    exit 1
  fi
done

echo "OK: $APPIMAGE — GStreamer AppRun hook and media plugins present"
