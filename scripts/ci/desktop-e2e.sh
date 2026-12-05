#!/usr/bin/env bash
# The `desktop-e2e` CI job, runnable as-is on a developer machine: one of the
# desktop crate's MCP end-to-end examples (apps/desktop/src-tauri/examples),
# which open real webview tabs in a Tauri app and drive them over MCP through
# the astral-mcp bridge binary, against DevLab.
#
# Usage (from the repo root):
#   scripts/ci/desktop-e2e.sh [EXAMPLE=collections_e2e] [OUT_DIR=./desktop-e2e]
# On Linux, wrap it in a display:
#   xvfb-run -a -s "-screen 0 1440x900x24" scripts/ci/desktop-e2e.sh
#
# What the examples need, and how it is provided here:
#
# * An isolated HOME. The example writes devmcp-settings.json and
#   projects.json to `dirs::data_dir()/astral`, the data directory the app
#   reads. That is `$HOME/Library/Application Support` on macOS; on the other
#   two OSes the same folder under the scratch HOME is made the data dir:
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
# * No network beyond DevLab: ASTRAL_GATEWAY_URL and SENTINEL_BASE_URL point at
#   a closed loopback port, so no example can enrol at the production gateway
#   (the default address) or reach Sentinel. The examples make no such call
#   today; this keeps it that way when one starts to.
# * No OS keychain by default: every example calls keep_examples_offline(),
#   which switches identity-broker's SecretStore to process memory (debug
#   builds only, #114), so a run never prompts for, reads or writes the
#   developer's login keychain. ASTRAL_E2E_MEMORY_SECRETS=0 opts back in to
#   the real keychain (the Linux CI leg for engine_e2e). The same call refuses
#   to start when the data directory is not under a temp dir; on Windows `dirs`
#   ignores HOME (see above), so this script sets ASTRAL_E2E_ALLOW_REAL_HOME=1.
# * The bridge: SAVED_TESTS_E2E_BRIDGE points at a debug astral-mcp built here.
# * DevLab on :4555 (SAVED_TESTS_E2E_URL).
# * Linux only (WebKitGTK engine, verified in a Debian trixie container):
#   - a display: the caller's xvfb-run (DISPLAY must be set);
#   - a D-Bus session bus, started here with dbus-launch when there is none:
#     WebKitGTK and the keyring crate both talk to it;
#   - an unlocked Secret Service (gnome-keyring-daemon) when one is
#     installed. Only used by a run with ASTRAL_E2E_MEMORY_SECRETS=0
#     (engine_e2e's keychain credential); the others use the memory store;
#   - software GL and no DMA-BUF renderer (Xvfb has no GPU), no AT-SPI bridge.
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
if [[ $OS == windows ]]; then
  # Build scripts drop DLLs (WebView2Loader.dll among them) next to the main
  # binaries in target/debug, while an example lives one level down in
  # target/debug/examples. Windows looks for a DLL beside the exe and on PATH,
  # so without this the example cannot start (bash reports exit 127).
  export PATH="$ROOT/target/debug:$ROOT/target/debug/deps:$PATH"
  echo "DLLs beside the binaries:"; ls "$ROOT"/target/debug/*.dll "$ROOT"/target/debug/examples/*.dll 2>/dev/null || echo "  (none)"
  # Loader DLLs a build script produced anywhere under target/debug. Copied
  # beside the example when it has none of its own (a no-op if the loader is
  # linked statically, which is the default for webview2-com: then none exist).
  echo "Loader DLLs in the build tree:"
  find "$ROOT/target/debug" -name 'WebView2Loader.dll' 2>/dev/null || true
  while IFS= read -r dll; do
    [[ -e "$ROOT/target/debug/examples/$(basename "$dll")" ]] || cp "$dll" "$ROOT/target/debug/examples/" || true
  done < <(find "$ROOT/target/debug/build" -name 'WebView2Loader.dll' 2>/dev/null)
  # Imported DLLs, so a missing one shows by name in the log.
  echo "Imports of $EXAMPLE_BIN:"
  { ldd "$EXAMPLE_BIN" 2>&1 || cygcheck "$EXAMPLE_BIN" 2>&1; } | head -60 || true
fi

CLEAN_DIRS=()
# E2E_HOME is the path bash uses; HOME_NATIVE the one handed to the app.
if [[ $OS == windows ]]; then
  E2E_ALLOW_REAL_HOME=1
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
  DEV_PARENT="$(mktemp -d /tmp/ae2e.XXXXXX)"
  DEV_DIR="$DEV_PARENT/dev"
  CLEAN_DIRS=("$E2E_HOME" "$DEV_PARENT")
  mkdir -p "$E2E_HOME/Library/Application Support"
  if [[ $OS == linux ]]; then
    export XDG_DATA_HOME="$E2E_HOME/Library/Application Support"
  fi
fi

# On exit (after the reports are copied below): stop DevLab and the D-Bus
# session, and remove the scratch HOME and dev dir this script created. Never
# on Windows: there E2E_HOME holds a junction to the real %APPDATA%.
e2e_cleanup() {
  devlab_stop
  if [[ -n "${DBUS_SESSION_BUS_PID:-}" && -n "${STARTED_DBUS:-}" ]]; then
    kill "$DBUS_SESSION_BUS_PID" 2>/dev/null || true
  fi
  local d
  for d in ${CLEAN_DIRS[@]+"${CLEAN_DIRS[@]}"}; do rm -rf "$d"; done
}
trap e2e_cleanup EXIT

if [[ $OS == linux ]]; then
  if [[ -z "${DISPLAY:-}" ]]; then
    echo "::error::No DISPLAY. Run this under xvfb-run (see the header)."
    exit 2
  fi
  export WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1
  if [[ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]]; then
    eval "$(dbus-launch --sh-syntax)"
    export DBUS_SESSION_BUS_ADDRESS
    STARTED_DBUS=1
  fi
  if command -v gnome-keyring-daemon >/dev/null; then
    # Started unlocked: it creates the default "login" keyring with this
    # throwaway password. Then a store/lookup round trip, so nothing races it.
    eval "$(printf astral-ci | gnome-keyring-daemon --daemonize --unlock --components=secrets 2>/dev/null | sed 's/^/export /')"
    if command -v secret-tool >/dev/null; then
      for n in $(seq 1 50); do
        if printf probe | secret-tool store --label=astral-probe astral probe >/dev/null 2>&1 \
          && [[ "$(secret-tool lookup astral probe 2>/dev/null)" == probe ]]; then
          secret-tool clear astral probe
          echo "Secret Service ready (attempt $n)."
          break
        fi
        sleep 0.2
      done
    fi
  else
    echo "gnome-keyring-daemon not installed: tests that use the keychain will fail."
  fi
fi

echo "HOME=$HOME_NATIVE ASTRAL_DEV_DIR=$DEV_DIR bridge=$BRIDGE example=$EXAMPLE"
set +e
HOME="$HOME_NATIVE" \
ASTRAL_DEV_DIR="$DEV_DIR" \
ASTRAL_E2E_ALLOW_REAL_HOME="${E2E_ALLOW_REAL_HOME:-}" \
ENGINE_E2E_URL="$DEVLAB_URL" \
ENGINE_E2E_BRIDGE="$BRIDGE" \
ASTRAL_GATEWAY_URL="http://127.0.0.1:9" \
SENTINEL_BASE_URL="http://127.0.0.1:9/v1" \
SAVED_TESTS_E2E_URL="$DEVLAB_URL" \
SAVED_TESTS_E2E_BRIDGE="$BRIDGE" \
  "$EXAMPLE_BIN" 2>&1 | tee "$OUT/$EXAMPLE.log"
rc=${PIPESTATUS[0]}
set -e

# 126/127 and the 128+ range mean the example never ran to its own exit (the
# program could not be started or was killed by a signal / loader error), not
# that a check failed. Say so instead of leaving a bare status.
if [[ $rc -eq 126 || $rc -eq 127 || $rc -ge 128 ]]; then
  if [[ $OS == windows ]]; then
    # Bash folds the loader's failure into 127. Ask Windows itself: the native
    # exit code names it (-1073741515 = 0xC0000135 DLL not found, -1073741701 =
    # 0xC000007B bad image, -1073741819 = 0xC0000005 crash).
    echo "Native exit code, run from PowerShell:"
    powershell -NoProfile -Command "& '$(cygpath -w "$EXAMPLE_BIN")' 2>&1 | Select-Object -First 20; 'native exit code: ' + \$LASTEXITCODE" || true
  fi
  echo "::error::$EXAMPLE exited with $rc before reporting a result: the binary could not start or was killed (a missing DLL or shared library, a crash at startup). $EXAMPLE_BIN exists=$([[ -f $EXAMPLE_BIN ]] && echo yes || echo no). See $OUT/$EXAMPLE.log."
fi

# The reports the run wrote (report.html per test, the collection report).
for d in test-runs collection-runs; do
  src="$E2E_HOME/Library/Application Support/astral/$d"
  if [[ -d "$src" ]]; then
    cp -R "$src" "$OUT/" || true
  fi
done

exit "$rc"
