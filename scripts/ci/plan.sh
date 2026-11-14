#!/usr/bin/env bash
# Decides which CI jobs a change needs. Reads the changed paths on stdin (one
# per line) and prints `key=value` lines: GITHUB_OUTPUT format in CI, plain
# text locally (scripts/prepush.sh reuses the groups).
#
# Env:
#   EVENT_NAME      pull_request | push | workflow_dispatch | schedule | local
#   WINDOWS_INPUT   "true" on a workflow_dispatch that asks for the Windows legs
#
# Groups (a path can be in several):
#   rust      crates, src-tauri, Cargo.*, xtask, the toolchain pin
#   ts        desktop frontend, shared packages (not gateway/sentinel), root TS config
#   gateway   packages/astral-gateway, packages/astral-sentinel
#   landing   apps/landing, packages/astral-ui
#   e2e       the developer-mode engine, the headless runner, DevLab, CI scripts
#   win       Windows-only behaviour: a path list (CDP, WebView2, tauri configs) plus
#             any changed .rs file whose content has cfg(windows), target_os = "windows",
#             windows_sys or winreg (read from the working tree)
# A workflow, Cargo.lock, this script or scripts/prepush.sh turns on every group
# except `win`, which only its own rules (plus the weekly schedule and a manual
# dispatch) turn on.
# Docs-only changes (docs/**, top-level *.md) and files in no group turn nothing on: only
# gitleaks runs.
set -euo pipefail

EVENT="${EVENT_NAME:-local}"
rust=false ts=false gateway=false landing=false e2e=false win=false

all_groups() { rust=true; ts=true; gateway=true; landing=true; e2e=true; }

# Windows-only code lives in many files, not in a few directories: a changed
# .rs file whose (post-change) content has any of these markers counts
# (cfg_attr too: main.rs has windows_subsystem behind one).
WIN_RE='cfg(_attr)?\(.*windows|target_os *= *"windows"|windows_sys|winreg'

while IFS= read -r f; do
  [ -n "$f" ] || continue
  # Planner or hook changes, workflows and the lockfile: everything is suspect.
  case "$f" in
    .github/workflows/*|.github/actions/*|Cargo.lock|scripts/ci/plan.sh|scripts/prepush.sh) all_groups ;;
  esac
  # Docs-only means docs/** or a top-level *.md. Anything under crates/, apps/,
  # integrations/, packages/, tools/ or scripts/ is never docs-only: Rust
  # embeds and tests some of those .md files (integrations/agents-md).
  case "$f" in
    docs/*) continue ;;
    */*) ;;
    *.md) continue ;;
  esac
  case "$f" in
    crates/*|apps/*/src-tauri/*|Cargo.toml|Cargo.lock|xtask/*|rust-toolchain*|.cargo/*|scripts/ci/gateway-gate-interop.sh|integrations/agents-md/*|tools/devlab/*|tools/mock-plugins/*|.github/release-manifest.example.json) rust=true ;;
  esac
  case "$f" in
    packages/astral-gateway/*|packages/astral-sentinel/*) gateway=true ;;
    packages/uadp-core/*) ts=true; gateway=true ;; # the gateway depends on it
    packages/*|apps/desktop/src/*|apps/desktop/*.ts|apps/desktop/*.json|apps/desktop/*.html|tools/mock-plugins/*|vitest.config.ts|tsconfig*) ts=true ;;
    integrations/*|scripts/*.mjs) ts=true ;; # collected by the root vitest (also scripts/ci/*.mjs)
    package.json|pnpm-lock.yaml|pnpm-workspace.yaml) ts=true; gateway=true; landing=true ;;
  esac
  case "$f" in
    apps/landing/*|packages/astral-ui/*) landing=true ;;
  esac
  case "$f" in
    crates/astral-mcp/*|crates/astral-test/*|crates/identity-broker/*|apps/desktop/src-tauri/src/*|apps/desktop/src-tauri/capabilities/*|apps/desktop/src-tauri/examples/*|apps/desktop/src-tauri/Cargo.toml|apps/desktop/src-tauri/build.rs|tools/devlab/*|scripts/ci/*) e2e=true ;;
  esac
  case "$f" in
    crates/astral-mcp/src/*cdp*|crates/astral-mcp/src/headless.rs|crates/astral-test/src/engine/*|apps/desktop/src-tauri/src/devmcp/engine/cdp.rs|apps/desktop/src-tauri/windows/*|apps/desktop/src-tauri/tauri.conf.json|apps/desktop/src-tauri/tauri.sidecar.conf.json|Cargo.lock|scripts/ci/desktop-e2e.sh|scripts/ci/astral-test-e2e.sh) win=true ;;
    *.rs) [ -f "$f" ] && grep -Eq "$WIN_RE" "$f" && win=true ;;
  esac
done

windows_on=false
case "$EVENT" in
  schedule)
    # Weekly: only the Windows legs.
    rust=false ts=false gateway=false landing=false e2e=false windows_on=true ;;
  workflow_dispatch)
    all_groups
    [ "${WINDOWS_INPUT:-}" = "true" ] && windows_on=true ;;
  pull_request|local)
    [ "$win" = true ] && windows_on=true ;;
  push)
    # Linux only on main: Windows never runs here.
    ;;
esac

test_rust=false; { [ "$rust" = true ] || [ "$gateway" = true ]; } && test_rust=true
test_ts=false;   { [ "$ts" = true ] || [ "$gateway" = true ] || [ "$landing" = true ]; } && test_ts=true

# Runner lists for the matrix jobs. macOS only on pull requests, Windows only
# when windows_on. An empty list means the job is skipped.
join() { local out="" x; for x in "$@"; do out="${out:+$out,}\"$x\""; done; printf '[%s]' "$out"; }
check_os=(); e2e_os=()
if [ "$rust" = true ] && [ "$EVENT" != push ]; then check_os+=(macos-latest); fi
if [ "$e2e" = true ]; then
  e2e_os+=(ubuntu-latest)
  [ "$EVENT" != push ] && e2e_os+=(macos-latest)
fi
if [ "$windows_on" = true ]; then check_os+=(windows-latest); e2e_os+=(windows-latest); fi

echo "rust=$rust"
echo "ts=$ts"
echo "gateway=$gateway"
echo "landing=$landing"
echo "e2e=$e2e"
echo "windows=$windows_on"
echo "test_rust=$test_rust"
echo "test_ts=$test_ts"
echo "check_os=$(join ${check_os[@]+"${check_os[@]}"})"
echo "e2e_os=$(join ${e2e_os[@]+"${e2e_os[@]}"})"
