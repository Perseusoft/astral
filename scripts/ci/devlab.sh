# shellcheck shell=bash
# Sourced by the CI scripts: start DevLab on 127.0.0.1:4555 unless something
# already answers there, and stop it again on exit (only if we started it).
# DEVLAB_URL picks another address: the port in it is the one DevLab is started
# on (scripts/prepush.sh uses a free port so it never touches a DevLab that is
# already running on 4555).
#
#   . scripts/ci/devlab.sh
#   devlab_up "$LOG_FILE"
#
# Plain bash + curl + node, so it runs the same on the Linux and macOS
# runners and in Git Bash on the Windows runner. DevLab has no dependencies
# (node: built-ins only), so no `pnpm install` is needed.

DEVLAB_URL="${DEVLAB_URL:-http://127.0.0.1:4555}"
DEVLAB_PID=""

# The port in DEVLAB_URL; 4555 when there is none (or it is not a number).
devlab_port() {
  local p="${DEVLAB_URL##*:}"
  p="${p%%/*}"
  case "$p" in ''|*[!0-9]*) p=4555 ;; esac
  printf '%s' "$p"
}

devlab_stop() {
  if [[ -n "$DEVLAB_PID" ]]; then
    kill "$DEVLAB_PID" 2>/dev/null || true
    DEVLAB_PID=""
  fi
}

devlab_up() {
  local log="$1"
  local root port
  port="$(devlab_port)"
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
  if curl -fs -o /dev/null "$DEVLAB_URL/login"; then
    if [[ "$port" != 4555 ]]; then
      # A port somebody chose for a private DevLab (scripts/prepush.sh): whatever
      # answers there is not ours, and a test run must not mutate it.
      echo "::error::something already answers at $DEVLAB_URL (a non-default port is never reused)."
      return 1
    fi
    echo "DevLab already answers at $DEVLAB_URL; using it."
    return 0
  fi
  echo "Starting DevLab ($root/tools/devlab/server.mjs), log: $log"
  node "$root/tools/devlab/server.mjs" --port "$port" >"$log" 2>&1 &
  DEVLAB_PID=$!
  trap devlab_stop EXIT
  local i
  for i in $(seq 1 100); do
    if curl -fs -o /dev/null "$DEVLAB_URL/login"; then
      echo "DevLab is up after ~$((i * 200)) ms."
      return 0
    fi
    if ! kill -0 "$DEVLAB_PID" 2>/dev/null; then
      echo "::error::DevLab exited before answering at $DEVLAB_URL (port taken?)."
      cat "$log" || true
      DEVLAB_PID=""
      return 1
    fi
    sleep 0.2
  done
  echo "::error::DevLab did not answer at $DEVLAB_URL/login within 20 s."
  cat "$log" || true
  return 1
}
