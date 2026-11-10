#!/usr/bin/env bash
# The bundled MCP bridge is inside the .deb and the AppImage (Linux).
#
#   check-linux-bundles.sh
#
# Shared by release.yml (job `build`, ubuntu leg) and the `release-dry-run` job
# in ci.yml. Run from the repository root after `tauri build`.
set -euo pipefail

DEB=$(find target/release/bundle/deb -name "*.deb" | head -1)
dpkg-deb -c "${DEB}" | grep -E "usr/bin/astral-mcp$"
# The AppImage is what the download page offers first on Linux.
# --appimage-extract needs no FUSE; it unpacks to ./squashfs-root.
APPIMAGE=$(find target/release/bundle/appimage -name "*.AppImage" | head -1)
WORK=$(mktemp -d)
cp "${APPIMAGE}" "${WORK}/a.AppImage"
chmod +x "${WORK}/a.AppImage"
(cd "${WORK}" && ./a.AppImage --appimage-extract >/dev/null)
test -x "${WORK}/squashfs-root/usr/bin/astral-mcp"
"${WORK}/squashfs-root/usr/bin/astral-mcp" --version
