#!/usr/bin/env bash
# The `desktop-e2e` CI job, runnable as-is on a developer machine: one of the
# desktop crate's MCP end-to-end examples (apps/desktop/src-tauri/examples),
# which open real webview tabs in a Tauri app and drive them over MCP through
# the astral-mcp bridge binary, against DevLab.
#
# Usage (from the repo root):
#   scripts/ci/desktop-e2e.sh [EXAMPLE=collections_e2e] [OUT_DIR=./desktop-e2e]
# On Linux, wrap it in a display: `xvfb-run -a scripts/ci/desktop-e2e.sh`.
#
# What the examples need, and how it is provided here:
#
# * An isolated HOME. The example writes devmcp-settings.json and
#   projects.json to `$HOME/Library/Application Support/astral`, which is the
#   data directory `dirs::data_dir()` gives the app on macOS. On the other two
#   OSes the app reads elsewhere, so that same folder is made the data dir:
#     Linux    XDG_DATA_HOME="$HOME/Library/Application Support"
#     Windows  `dirs` asks the shell for FOLDERID_RoamingAppData and ignores
#              %APPDATA%, so the folder is a junction to the real %APPDATA%.
#              Not isolated from the runner's profile — a CI runner is thrown
#              away after the job, so that is acceptable there; do not run
#              this script on Windows on a machine whose Astral data you keep.
# * A short ASTRAL_DEV_DIR. On macOS/Linux the bridge talks to the app over
#   `<dir>/mcp.sock` and a Unix socket path is capped at ~104 bytes, so the
#   dir lives directly under /tmp. On Windows it is a named pipe whose name is
#   derived from the dir, so any path works.
# * The bridge: SAVED_TESTS_E2E_BRIDGE points at a debug astral-mcp built here.
# * DevLab on :4555 (SAVED_TESTS_E2E_URL).
set -euo pipefail

EXAMPLE="${1:-collections_e2e}"
OUT="${2:-$PWD/desktop-e2e}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$OUT"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) OS=windows ;;
  Darwin)               OS=macos ;;
  *)                    OS=linux ;;
esac

# shellcheck source=scripts/ci/devlab.sh
. "$ROOT/scripts/ci/devlab.sh"
devlab_up "$OUT/devlab.log"

cd "$ROOT"
# Built here, with the caller's HOME, and run directly below: under the
# isolated HOME a toolchain manager's cargo shim (rustup, mise) would no
# longer find its own configuration.
cargo build -p astral-mcp
cargo build -p astral-desktop --example "$EXAMPLE"
EXT=""
[[ $OS == windows ]] && EXT=".exe"
BRIDGE="$ROOT/target/debug/astral-mcp${EXT}"
EXAMPLE_BIN="$ROOT/target/debug/examples/${EXAMPLE}${EXT}"
test -x "$BRIDGE"
test -x "$EXAMPLE_BIN"

# E2E_HOME is the path bash uses; HOME_NATIVE the one handed to the app.
if [[ $OS == windows ]]; then
  E2E_HOME="${RUNNER_TEMP:-$TEMP}/astral-e2e-home"
  E2E_HOME="$(cygpath -u "$E2E_HOME")"
  mkdir -p "$E2E_HOME/Library"
  HOME_NATIVE="$(cygpath -w "$E2E_HOME")"
  APPDATA_DIR="$(powershell -NoProfile -Command '[Environment]::GetFolderPath("ApplicationData")' | tr -d '\r')"
  if [[ ! -e "$E2E_HOME/Library/Application Support" ]]; then
    powershell -NoProfile -Command "New-Item -ItemType Junction -Path '${HOME_NATIVE}\Library\Application Support' -Target '${APPDATA_DIR}' | Out-Null"
  fi
  DEV_DIR="$(cygpath -w "${RUNNER_TEMP:-$TEMP}")\\astral-e2e-dev"
  BRIDGE="$(cygpath -w "$BRIDGE")"
else
  E2E_HOME="$(mktemp -d "${TMPDIR:-/tmp}/astral-e2e-home.XXXXXX")"
  HOME_NATIVE="$E2E_HOME"
  # Not $TMPDIR: on macOS that is already ~50 bytes deep.
  DEV_DIR="$(mktemp -d /tmp/ae2e.XXXXXX)/dev"
  mkdir -p "$E2E_HOME/Library/Application Support"
  if [[ $OS == linux ]]; then
    export XDG_DATA_HOME="$E2E_HOME/Library/Application Support"
  fi
fi

echo "HOME=$HOME_NATIVE ASTRAL_DEV_DIR=$DEV_DIR bridge=$BRIDGE example=$EXAMPLE"
set +e
HOME="$HOME_NATIVE" \
ASTRAL_DEV_DIR="$DEV_DIR" \
SAVED_TESTS_E2E_URL="$DEVLAB_URL" \
SAVED_TESTS_E2E_BRIDGE="$BRIDGE" \
  "$EXAMPLE_BIN" 2>&1 | tee "$OUT/$EXAMPLE.log"
rc=${PIPESTATUS[0]}
set -e

# The reports the run wrote (report.html per test, the collection report).
for d in test-runs collection-runs; do
  src="$E2E_HOME/Library/Application Support/astral/$d"
  if [[ -d "$src" ]]; then
    cp -R "$src" "$OUT/" || true
  fi
done

exit "$rc"
