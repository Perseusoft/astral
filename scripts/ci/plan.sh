#!/usr/bin/env bash
# Decides which CI jobs a change needs. Reads the changed paths on stdin (one
# per line) and prints `key=value` lines: GITHUB_OUTPUT format in CI, plain
# text locally (scripts/prepush.sh reuses the groups).
#
# Env:
#   EVENT_NAME      pull_request | push | workflow_dispatch | schedule | local
#   WINDOWS_INPUT   "true" on a workflow_dispatch that asks for the Windows legs
#   PR_LABELS       pull_request: the PR's labels as a JSON array (toJSON of
#                   github.event.pull_request.labels.*.name); `ci: macos` and
#                   `ci: windows` ask for those legs
#   PR_ACTION       pull_request: the event's action (opened, synchronize, labeled, ...)
#   PR_LABEL        pull_request, action labeled: the label that was just added
#
# On a pull request the Linux legs always follow the paths; macOS and Windows
# run only when the PR carries `ci: macos` / `ci: windows` (macOS is otherwise
# covered by the local pre-push hook, scripts/prepush.sh). Labels are matched
# case-insensitively. A `labeled` event for `ci: macos` or `ci: windows` gets
# the full plan, exactly as `synchronize` would (the workflow cancels the older
# run on the same head); a `labeled` event for any other label plans nothing.
#
# Groups (a path can be in several):
#   rust      crates, src-tauri, Cargo.*, xtask, the toolchain pin
#   ts        desktop frontend, shared packages (not gateway/sentinel), root TS config
#   gateway   packages/astral-gateway, packages/astral-sentinel
#   landing   apps/landing, packages/astral-ui
#   e2e       the developer-mode engine, the headless runner, DevLab, CI scripts
# A workflow, Cargo.lock, this script or scripts/prepush.sh turns on every group.
# Windows has no path group: it runs on the weekly schedule, on a manual dispatch
# with `windows: true` and on a PR labelled `ci: windows`.
# Docs-only changes (docs/**, top-level *.md) and files in no group turn nothing on: only
# gitleaks runs.
set -euo pipefail

EVENT="${EVENT_NAME:-local}"
rust=false ts=false gateway=false landing=false e2e=false

all_groups() { rust=true; ts=true; gateway=true; landing=true; e2e=true; }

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
    crates/astral-mcp/*|crates/astrald/*|crates/astral-test/*|crates/identity-broker/*|apps/desktop/src-tauri/src/*|apps/desktop/src-tauri/capabilities/*|apps/desktop/src-tauri/examples/*|apps/desktop/src-tauri/Cargo.toml|apps/desktop/src-tauri/build.rs|tools/devlab/*|scripts/ci/*) e2e=true ;;
  esac
done

windows_on=false macos_on=false
case "$EVENT" in
  schedule)
    # Weekly: only the Windows legs.
    rust=false ts=false gateway=false landing=false e2e=false windows_on=true ;;
  workflow_dispatch)
    all_groups
    macos_on=true
    [ "${WINDOWS_INPUT:-}" = "true" ] && windows_on=true ;;
  pull_request)
    # PR_LABELS can lag the event: on `labeled`, PR_LABEL counts as present.
    labels="$(printf '%s\n%s\n' "${PR_LABELS:-}" "$([ "${PR_ACTION:-}" = labeled ] && printf '["%s"]' "${PR_LABEL:-}")" | tr '[:upper:]' '[:lower:]')"
    has_label() { printf '%s\n' "$labels" | grep -Fq "\"$1\""; }
    has_label 'ci: macos' && macos_on=true
    has_label 'ci: windows' && windows_on=true ;;
  local)
    macos_on=true ;; # the hook runs the macOS legs itself, see scripts/prepush.sh
  push)
    # Linux only on main: neither macOS nor Windows runs here.
    ;;
esac

# Runner lists for the matrix jobs. An empty list means the job is skipped.
# macOS needs the group it would check; Windows runs whenever it is on.
join() { local out="" x; for x in "$@"; do out="${out:+$out,}\"$x\""; done; printf '[%s]' "$out"; }
check_os=(); e2e_os=()
if [ "$rust" = true ] && [ "$macos_on" = true ]; then check_os+=(macos-latest); fi
if [ "$e2e" = true ]; then
  e2e_os+=(ubuntu-latest)
  [ "$macos_on" = true ] && e2e_os+=(macos-latest)
fi
if [ "$windows_on" = true ]; then check_os+=(windows-latest); e2e_os+=(windows-latest); fi

# A label other than the two that ask for a leg: nothing to run.
if [ "$EVENT" = pull_request ] && [ "${PR_ACTION:-}" = labeled ]; then
  case "$(printf '%s' "${PR_LABEL:-}" | tr '[:upper:]' '[:lower:]')" in
    'ci: macos'|'ci: windows') ;;
    *)
      rust=false ts=false gateway=false landing=false e2e=false windows_on=false
      check_os=(); e2e_os=() ;;
  esac
fi

test_rust=false; { [ "$rust" = true ] || [ "$gateway" = true ]; } && test_rust=true
test_ts=false;   { [ "$ts" = true ] || [ "$gateway" = true ] || [ "$landing" = true ]; } && test_ts=true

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
