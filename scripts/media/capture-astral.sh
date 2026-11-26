#!/usr/bin/env bash
# The four real Astral screenshots of the social carousel, in Spanish and in
# English, with no one at the keyboard (docs/Astral_Demo_Videos.md, "Capturas
# reales para el carrusel"). macOS only.
#
#   scripts/media/capture-astral.sh [FOOTAGE_DIR]
#   scripts/media/capture-astral.sh --audit [OUT]
#
# --audit: the UI audit instead of the carousel. One run, Spanish UI only, full
# window shots of every main screen (start page, shell with and without the chat
# column, the workspace sidebar, every Settings section) in the light AND the dark
# theme, forced with the app's own theme button, so the OS appearance does not
# matter. Written to OUT/<light|dark>/NN-<name>.png; OUT defaults to
# <repo>/target/ui-audit. The layout is 1:1 with the window (STUDIO_CAPTURE_ZOOM
# defaults to 1.0 here, not 2.0).
#   scripts/media/capture-astral.sh --video dia2 [OUT.mov]
#
# FOOTAGE_DIR defaults to $STUDIO_FOOTAGE_DIR, or <repo>/target/studio-capture.
# It ends up with, per language (es, en):
#   FOOTAGE_DIR/<lang>/01-guardar.png .. 04-zoom.png        crops (about 4:3), for the slides
#   FOOTAGE_DIR/<lang>/full-01-guardar.png .. full-04-zoom.png   the whole window
# perseu-studio's build.mjs reads footage/<lang>/<file>: point FOOTAGE_DIR at
# the unit's footage folder.
#
# --video dia2 records the day-2 film footage instead: one continuous take
# (about 40 s, English by default (STUDIO_VIDEO_LANG), light theme, window 1600x900, browser panel expanded, UI at 1.5x so it reads on a phone; STUDIO_VIDEO_ZOOM changes that) of the
# password-manager flow: sign in to DevLab, "Guardar", sign out, fill from the
# key in the address bar, Settings, Passwords. The window region is recorded
# with `screencapture -v` (Screen Recording for the terminal). With Accessibility
# granted to the terminal the pointer and keys are real events, so the cursor and
# clicks show; without it the take uses the app's native input and has no visible
# cursor. STUDIO_CAPTURE_INPUT=native forces that. OUT defaults to
# ~/Desktop/ASTRAL_SERIE_0.2.8/dia-2/studio/contrasenas-llavero.mov. The series films are English only.
#
# STUDIO_CAPTURE_ZOOM (default 2.0) emulates a Retina density on a 1x display
# and STUDIO_CAPTURE_WINDOW (default 1600x1000, logical px) is the window size.
#
# What it does, so nothing needs your hands or your data:
#   * starts DevLab and the Vite dev server of apps/desktop on free ports (never
#     4555 or 1420, which your own copies may be using);
#   * runs the `studio_capture` example (apps/desktop/src-tauri/examples) once
#     per language, each with a fresh throwaway HOME at /tmp/astral-demo (also
#     CFFIXED_USER_HOME, so WebKit's data store stays in it), a short
#     ASTRAL_DEV_DIR, the in-memory secret store and an in-memory password
#     keychain: it never touches your Astral, your Application Support folder or
#     your keychain, and never prompts for it;
#   * the example's window is raised for about a minute per language (a covered
#     window would capture stale pixels), then everything is deleted again.
#
# Needs: macOS with Screen Recording granted to the terminal, light appearance,
# a display large enough for a 1600x1000 window, network access for
# https://astrallab.dev (shot 4), pnpm and node.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
AUDIT=0
VIDEO=""
if [[ "${1:-}" == "--audit" ]]; then AUDIT=1; shift; fi
if [[ "${1:-}" == --video ]]; then
  [[ "${2:-}" == dia2 ]] || { echo "capture-astral.sh: --video needs a take name (dia2)" >&2; exit 2; }
  VIDEO=dia2
  VIDEO_OUT="${3:-$HOME/Desktop/ASTRAL_SERIE_0.2.8/dia-2/studio/contrasenas-llavero.mov}"
  OUT="${STUDIO_FOOTAGE_DIR:-$ROOT/target/studio-capture}/video"
elif [[ $AUDIT == 1 ]]; then
  OUT="${1:-$ROOT/target/ui-audit}"
else
  OUT="${1:-${STUDIO_FOOTAGE_DIR:-$ROOT/target/studio-capture}}"
fi
DEMO_HOME=/tmp/astral-demo

[[ "$(uname -s)" == Darwin ]] || { echo "capture-astral.sh: macOS only" >&2; exit 2; }
if [[ $AUDIT == 0 && -z "$VIDEO" ]] && defaults read -g AppleInterfaceStyle >/dev/null 2>&1; then
  echo "capture-astral.sh: the system appearance is dark; switch it to light (the shots are light theme)." >&2
  exit 2
fi
mkdir -p "$OUT"

free_port() {
  local p="$1"
  while lsof -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; do p=$((p + 1)); done
  echo "$p"
}

DEVLAB_PORT="$(free_port 4566)"
UI_PORT="$(free_port 1431)"
DEVLAB_URL="http://127.0.0.1:$DEVLAB_PORT"
UI_URL="http://localhost:$UI_PORT"
PIDS=()
LOGS="$(mktemp -d /tmp/studio-capture-logs.XXXXXX)"

cleanup() {
  local p
  for p in ${PIDS[@]+"${PIDS[@]}"}; do kill "$p" 2>/dev/null || true; done
  rm -rf "$DEMO_HOME" "$LOGS"
}
trap cleanup EXIT

# What the examples can write in the real Application Support folder, so the
# run can prove it left them alone (your running Astral writes other files).
REAL_DATA="$HOME/Library/Application Support/astral"
snapshot() {
  local f
  for f in passwords.sqlite passwords.sqlite-wal devmcp-settings.json projects.json test-runs collection-runs; do
    if [[ -e "$REAL_DATA/$f" ]]; then stat -f "$f %m %z" "$REAL_DATA/$f"; else echo "$f absent"; fi
  done
}
SNAP_BEFORE="$(snapshot)"

echo "== building (astral-mcp, studio_capture)"
cd "$ROOT"
cargo build -p astral-mcp
cargo build -p astral-desktop --example studio_capture

echo "== DevLab on $DEVLAB_URL, UI on $UI_URL"
node "$ROOT/tools/devlab/server.mjs" --port "$DEVLAB_PORT" >"$LOGS/devlab.log" 2>&1 &
PIDS+=($!)
(cd "$ROOT/apps/desktop" && exec pnpm exec vite --port "$UI_PORT" --strictPort --host 127.0.0.1) >"$LOGS/vite.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 100); do
  if curl -fs -o /dev/null "$DEVLAB_URL/login" && curl -fs -o /dev/null "$UI_URL/"; then break; fi
  sleep 0.3
done
curl -fs -o /dev/null "$DEVLAB_URL/login" || { echo "DevLab did not start"; cat "$LOGS/devlab.log"; exit 1; }
curl -fs -o /dev/null "$UI_URL/" || { echo "Vite did not start"; cat "$LOGS/vite.log"; exit 1; }

run_language() {
  local lang="$1" dest="$OUT/$1"
  [[ $AUDIT == 1 ]] && dest="$OUT"
  if [[ -e "$DEMO_HOME" && ! -f "$DEMO_HOME/.studio-capture" ]]; then
    echo "capture-astral.sh: $DEMO_HOME exists and is not ours; remove it first." >&2
    exit 2
  fi
  rm -rf "$DEMO_HOME"
  mkdir -p "$DEMO_HOME/Library/Application Support" "$DEMO_HOME/.claude" "$DEMO_HOME/bin" "$DEMO_HOME/dev"
  : >"$DEMO_HOME/.studio-capture"
  # Developer mode looks for astral-mcp next to the running executable.
  cp "$ROOT/target/debug/examples/studio_capture" "$DEMO_HOME/bin/studio_capture"
  cp "$ROOT/target/debug/astral-mcp" "$DEMO_HOME/bin/astral-mcp"
  mkdir -p "$dest"
  echo "== language: $lang"
  set +e
  # TMPDIR=/tmp: the example refuses a data directory that is not under it.
  CFFIXED_USER_HOME="$DEMO_HOME" HOME="$DEMO_HOME" TMPDIR=/tmp/ ASTRAL_DEV_DIR="$DEMO_HOME/dev" \
    ASTRAL_GATEWAY_URL="http://127.0.0.1:9" SENTINEL_BASE_URL="http://127.0.0.1:9/v1" \
    STUDIO_CAPTURE_UI="$UI_URL" STUDIO_CAPTURE_DEVLAB="$DEVLAB_URL" STUDIO_CAPTURE_LANG="$lang" STUDIO_CAPTURE_MODE="$([[ $AUDIT == 1 ]] && echo ui-audit || echo carousel)" STUDIO_CAPTURE_ZOOM="${STUDIO_CAPTURE_ZOOM:-$([[ $AUDIT == 1 ]] && echo 1.0 || echo 2.0)}" STUDIO_CAPTURE_WINDOW="${STUDIO_CAPTURE_WINDOW:-1600x1000}" STUDIO_CAPTURE_SETTINGS_ZOOM="${STUDIO_CAPTURE_SETTINGS_ZOOM:-3.0}" STUDIO_CAPTURE_OUT="$dest" \
    "$DEMO_HOME/bin/studio_capture" 2>&1 | grep -v "^mise \|^\[WARN\] migrate" | tee "$LOGS/example-$lang.log"
  local rc=${PIPESTATUS[0]}
  set -e
  pkill -f "$DEMO_HOME/bin/studio_capture" 2>/dev/null || true
  rm -rf "$DEMO_HOME"
  if [[ $rc -ne 0 ]]; then echo "studio_capture failed for $lang (exit $rc)" >&2; exit 1; fi
}

if [[ -n "$VIDEO" ]]; then
  mkdir -p "$(dirname "$VIDEO_OUT")"
  VIDEO_TMP="$LOGS/take.mov"
  export STUDIO_CAPTURE_VIDEO="$VIDEO_TMP" STUDIO_CAPTURE_ZOOM="${STUDIO_VIDEO_ZOOM:-1.5}" STUDIO_CAPTURE_SETTINGS_ZOOM="${STUDIO_VIDEO_ZOOM:-1.5}" STUDIO_CAPTURE_WINDOW=1600x900
  # The app language of the take: English by default (most posts go out in English).
  run_language "${STUDIO_VIDEO_LANG:-en}"
  [[ -s "$VIDEO_TMP" ]] || { echo "no recording was written" >&2; exit 1; }
  mv "$VIDEO_TMP" "$VIDEO_OUT"
  echo "== video written"
  ffprobe -v error -show_entries stream=width,height,r_frame_rate,duration -of default=nw=1 "$VIDEO_OUT" 2>/dev/null || ls -l "$VIDEO_OUT"
  SNAP_AFTER="$(snapshot)"
  if [[ "$SNAP_BEFORE" != "$SNAP_AFTER" ]]; then
    echo "WARNING: files the examples could write in $REAL_DATA changed during the run" >&2
    exit 1
  fi
  echo "== the real Application Support folder was not touched by the run"
  exit 0
fi
run_language es
[[ $AUDIT == 1 ]] || run_language en

# perseu-studio reads one file per slide from footage/<name>.png: Spanish there.
# (the carousel reads footage/<lang>/<file>)

echo "== written"
if [[ $AUDIT == 1 ]]; then FILES=("$OUT"/light/*.png "$OUT"/dark/*.png); else FILES=("$OUT"/es/*.png "$OUT"/en/*.png); fi
ls -l "${FILES[@]}" | awk '{print $5, $9}'
for f in "${FILES[@]}"; do
  sips -g pixelWidth -g pixelHeight "$f" | awk -v f="$f" '/pixel/ {printf "%s %s ", $1, $2} END {print f}'
done

SNAP_AFTER="$(snapshot)"
if [[ "$SNAP_BEFORE" != "$SNAP_AFTER" ]]; then
  echo "WARNING: files the examples could write in $REAL_DATA changed during the run:" >&2
  diff <(echo "$SNAP_BEFORE") <(echo "$SNAP_AFTER") >&2 || true
  exit 1
fi
echo "== the real Application Support folder was not touched by the run"
