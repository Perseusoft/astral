#!/usr/bin/env bash
# The bundled MCP bridge and the astrald service are inside the .deb and the AppImage (Linux), and both
# carry a .desktop entry that makes Astral a web-browser candidate (#83).
#
#   check-linux-bundles.sh
#
# Shared by release.yml (job `build`, ubuntu leg) and the `release-dry-run` job
# in ci.yml. Run from the repository root after `tauri build`.
set -euo pipefail

DEB=$(find target/release/bundle/deb -name "*.deb" | head -1)
dpkg-deb -c "${DEB}" | grep -E "usr/bin/astral-mcp$"
dpkg-deb -c "${DEB}" | grep -E "usr/bin/astrald$"

# The desktop entry must declare the http handler and receive the URL (`%u`).
# This is what makes the desktop list Astral as a browser at all.
check_desktop_entry() {
  local entry="$1" where="$2"
  test -f "${entry}" || { echo "no .desktop entry in ${where}" >&2; exit 1; }
  grep -q '^MimeType=x-scheme-handler/http' "${entry}" || { echo "${where}: MimeType lacks x-scheme-handler/http" >&2; cat "${entry}" >&2; exit 1; }
  grep -qE '^Exec=.* %u' "${entry}" || { echo "${where}: Exec does not take %u" >&2; cat "${entry}" >&2; exit 1; }
}
DEB_DIR=$(mktemp -d)
dpkg-deb -x "${DEB}" "${DEB_DIR}"
check_desktop_entry "$(find "${DEB_DIR}/usr/share/applications" -name '*.desktop' | head -1)" "the .deb"
# The AppImage is what the download page offers first on Linux.
# --appimage-extract needs no FUSE; it unpacks to ./squashfs-root.
APPIMAGE=$(find target/release/bundle/appimage -name "*.AppImage" | head -1)
WORK=$(mktemp -d)
cp "${APPIMAGE}" "${WORK}/a.AppImage"
chmod +x "${WORK}/a.AppImage"
(cd "${WORK}" && ./a.AppImage --appimage-extract >/dev/null)
test -x "${WORK}/squashfs-root/usr/bin/astral-mcp"
"${WORK}/squashfs-root/usr/bin/astral-mcp" --version
test -x "${WORK}/squashfs-root/usr/bin/astrald"
"${WORK}/squashfs-root/usr/bin/astrald" --version
check_desktop_entry "$(find "${WORK}/squashfs-root" -maxdepth 4 -name '*.desktop' | head -1)" "the AppImage"
