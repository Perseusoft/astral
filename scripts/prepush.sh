#!/usr/bin/env bash
# Local pre-push checks: only what the push changes, in parallel, failing fast.
#
# Installed as git's pre-push hook: `pnpm install` runs the `prepare` script,
# which sets core.hooksPath to .githooks/, whose pre-push calls this script.
# Skip it with the standard `git push --no-verify`; there is no other bypass.
#
# Usage:
#   scripts/prepush.sh                      as the hook: ref updates arrive on stdin
#   scripts/prepush.sh --base A --head B    check the range A..B (testing, CI)
#   scripts/prepush.sh                      from a terminal: upstream (or origin/main)..HEAD
#
# What it runs, by what changed (the classifier is scripts/ci/plan.sh, the one
# CI uses to pick its jobs):
#   always   gitleaks on the pushed commits, if installed
#   rust     the CI clippy command, then `cargo test -p <changed crates>` (CI runs
#            --all; a crate that only depends on a changed one is not retested here)
#   ts       pnpm type-check, vitest related (root config and the Solid config)
#   gateway  bun test in packages/astral-gateway
#   landing  pnpm --filter @astral/landing build
# Never reads a secret, never runs the desktop e2e (it needs a temporary HOME
# and a display). Docs-only pushes run gitleaks alone.
#
# `cargo fmt` is not run: CI does not check formatting and the tree is not
# rustfmt-clean, so a fmt gate here would fail pushes CI accepts.
set -uo pipefail

# git exports these to hooks (GIT_DIR and GIT_INDEX_FILE point at the repository
# being pushed). Left set, every `git` the checks run — including the ones tests
# run in temporary directories — would read and write this repository instead:
# a `git init` there once rewrote core.bare in the shared config. Resolve the
# repository from the working directory instead.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX GIT_COMMON_DIR \
  GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE \
  GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT GIT_QUARANTINE_PATH

ROOT="$(git rev-parse --show-toplevel)" || exit 1
cd "$ROOT" || exit 1
ZERO=0000000000000000000000000000000000000000
SECONDS=0

warn() { printf 'prepush: warning: %s\n' "$*" >&2; }
info() { printf 'prepush: %s\n' "$*"; }

# --- ranges to check -------------------------------------------------------
# The commit to diff a new or unknown remote tip against: the upstream of the
# pushed local branch ($2, a ref name, optional), else HEAD's upstream, else
# origin/main. Prints nothing when none of them exists.
fallback_base() {
  local up="" br="${2:-}"
  br="${br#refs/heads/}"
  [ -z "$br" ] || up="$(git rev-parse --abbrev-ref --symbolic-full-name "${br}@{u}" 2>/dev/null || true)"
  [ -n "$up" ] || up="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)"
  [ -n "$up" ] || up=origin/main
  git rev-parse --verify -q "$up" >/dev/null || return 0
  git merge-base "$up" "$1" 2>/dev/null || true
}

RANGES=() # "base head" pairs; an empty base means "the whole history of head"
BASE_ARG="" HEAD_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --base|--head)
      if [ $# -lt 2 ]; then echo "prepush: $1 needs a value" >&2; exit 2; fi
      if [ "$1" = --base ]; then BASE_ARG="$2"; else HEAD_ARG="$2"; fi
      shift 2 ;;
    *) shift ;; # the hook's <remote> <url> arguments
  esac
done

if [ -n "$BASE_ARG" ] || [ -n "$HEAD_ARG" ]; then
  RANGES+=("${BASE_ARG:-$(fallback_base "${HEAD_ARG:-HEAD}")} ${HEAD_ARG:-HEAD}")
else
  saw_update=false
  if [ ! -t 0 ]; then
    while read -r lref lsha rref rsha; do
      [ -n "${lsha:-}" ] || continue
      saw_update=true
      [ "$lsha" = "$ZERO" ] && continue            # deleting a ref
      case "${rref:-}" in refs/tags/*) continue ;; esac  # tags point at commits already checked
      base=""
      if [ "$rsha" != "$ZERO" ] && git cat-file -e "${rsha}^{commit}" 2>/dev/null; then
        base="$rsha"
      else
        base="$(fallback_base "$lsha" "${lref:-}")"
      fi
      RANGES+=("${base} ${lsha}")
    done
  fi
  # A terminal, or stdin with no ref updates at all (not a real hook call):
  # check HEAD against its upstream.
  if [ "$saw_update" = false ]; then
    RANGES+=("$(fallback_base HEAD) HEAD")
  fi
fi

if [ "${#RANGES[@]}" -eq 0 ]; then
  info "nothing to check"
  exit 0
fi

# --- what changed ----------------------------------------------------------
FILES=""
LOG_RANGES=()
for r in "${RANGES[@]}"; do
  base="${r%% *}"; head="${r##* }"
  if [ -n "$base" ] && ! git rev-parse --verify -q "${base}^{commit}" >/dev/null; then
    warn "base ${base} is not a commit here: checking the whole history of ${head}"
    base=""
  fi
  if [ -z "$base" ]; then
    # No base (root push, no upstream and no origin/main): everything in the
    # pushed ref is new to the remote.
    warn "no base to compare ${head} with (no upstream, no origin/main): checking its whole history"
    FILES="${FILES}$(git ls-tree -r --name-only "$head")"$'\n'
    LOG_RANGES+=("${head}")
  else
    FILES="${FILES}$(git diff --no-renames --name-only "$base" "$head")"$'\n'
    LOG_RANGES+=("${base}..${head}")
  fi
done
FILES="$(printf '%s' "$FILES" | sed '/^$/d' | sort -u)"

PLAN="$(printf '%s\n' "$FILES" | EVENT_NAME=local bash scripts/ci/plan.sh)"
flag() { printf '%s\n' "$PLAN" | grep -q "^$1=true$"; }

# Existing files only (a deleted file cannot be a vitest `related` target).
existing() { while IFS= read -r f; do [ -n "$f" ] && [ -f "$f" ] && printf '%s\n' "$f"; done; }

# --- jobs ------------------------------------------------------------------
TMP="$(mktemp -d "${TMPDIR:-/tmp}/prepush.XXXXXX")"
JOBS=() PIDS=()
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

kill_tree() {
  local p c
  for c in $(pgrep -P "$1" 2>/dev/null); do kill_tree "$c"; done
  kill "$1" 2>/dev/null || true
}
on_signal() { for p in ${PIDS[@]+"${PIDS[@]}"}; do kill_tree "$p"; done; exit 130; }
trap on_signal INT TERM

# start NAME CMD...: run CMD in the background, log to $TMP/NAME.log, rc to $TMP/NAME.rc
start() {
  local name="$1"; shift
  JOBS+=("$name")
  (
    t0=$SECONDS
    "$@" >"$TMP/$name.log" 2>&1
    rc=$?
    echo "$((SECONDS - t0))" >"$TMP/$name.secs"
    echo "$rc" >"$TMP/$name.rc"
  ) &
  PIDS+=("$!")
  info "start  $name"
}

job_gitleaks() {
  local r rc=0
  for r in "${LOG_RANGES[@]}"; do
    gitleaks git --no-banner --redact --exit-code 1 --config .gitleaks.toml --log-opts="$r" . || rc=1
  done
  return $rc
}

job_rust() {
  cargo clippy --all -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names || return 1
  local pkgs
  pkgs="$(rust_packages)"
  if [ "$pkgs" = "--all" ]; then
    cargo test --all
  elif [ -n "$pkgs" ]; then
    # shellcheck disable=SC2086 # intentional word splitting: "-p a -p b"
    cargo test $pkgs
  else
    echo "no crate changed: clippy only"
  fi
}

# "-p name -p name", "--all" (Cargo.lock, toolchain or workspace manifest), or "".
rust_packages() {
  local f d name out=""
  while IFS= read -r f; do
    case "$f" in
      Cargo.lock|Cargo.toml|rust-toolchain*|.cargo/*) echo "--all"; return ;;
      crates/*|apps/*/src-tauri/*|xtask/*) ;;
      *) continue ;;
    esac
    d="$(dirname "$f")"
    while [ "$d" != "." ] && [ ! -f "$d/Cargo.toml" ]; do d="$(dirname "$d")"; done
    [ "$d" != "." ] || continue
    name="$(sed -n '/^\[package\]/,/^\[/{s/^name *= *"\(.*\)".*/\1/p;}' "$d/Cargo.toml" | head -1)"
    [ -n "$name" ] || continue
    case " $out " in *" -p $name "*) ;; *) out="$out -p $name" ;; esac
  done <<EOT
$FILES
EOT
  echo "$out"
}

job_ts() {
  pnpm type-check || return 1
  local rel
  rel="$(printf '%s\n' "$FILES" | existing | grep -E '\.(ts|tsx|js|jsx|mjs|cjs)$' | grep -Ev '^packages/astral-(gateway|sentinel)/' || true)"
  if printf '%s\n' "$FILES" | grep -qE '^(package\.json|pnpm-lock\.yaml|vitest\.config\.ts)$'; then
    pnpm test && pnpm vitest run --config apps/desktop/vitest.solid.config.ts
  elif [ -n "$rel" ]; then
    # shellcheck disable=SC2086
    pnpm vitest related --run --passWithNoTests $rel \
      && pnpm vitest related --run --passWithNoTests --config apps/desktop/vitest.solid.config.ts $rel
  fi
}

job_gateway() { (cd packages/astral-gateway && bun test); }
job_landing() { pnpm --filter @astral/landing build; }

need() { command -v "$1" >/dev/null 2>&1; }
have_node_modules() { [ -d node_modules ]; }

# --- launch ----------------------------------------------------------------
info "range(s): ${LOG_RANGES[*]}"
info "changed files: $(printf '%s\n' "$FILES" | sed '/^$/d' | wc -l | tr -d ' ')"

if need gitleaks; then
  start gitleaks job_gitleaks
else
  warn "gitleaks is not installed: the secret scan was SKIPPED (brew install gitleaks). CI will run it."
fi
if flag rust; then
  if need cargo; then start rust job_rust; else warn "cargo not found: Rust checks skipped"; fi
fi
if flag ts; then
  if need pnpm && have_node_modules; then start ts job_ts; else warn "pnpm or node_modules missing (run pnpm install): TypeScript checks skipped"; fi
fi
if flag gateway; then
  if need bun && have_node_modules; then start gateway job_gateway; else warn "bun or node_modules missing: gateway tests skipped"; fi
fi
if flag landing; then
  if need pnpm && have_node_modules; then start landing job_landing; else warn "pnpm or node_modules missing: landing build skipped"; fi
fi

# --- wait, failing fast ----------------------------------------------------
failed=""
done_list=" "
while :; do
  pending=0
  for j in ${JOBS[@]+"${JOBS[@]}"}; do
    case "$done_list" in *" $j "*) continue ;; esac
    if [ -f "$TMP/$j.rc" ]; then
      done_list="$done_list$j "
      rc="$(cat "$TMP/$j.rc")"
      if [ "$rc" = 0 ]; then
        info "ok     $j ($(cat "$TMP/$j.secs")s)"
      else
        info "FAILED $j ($(cat "$TMP/$j.secs")s, exit $rc)"
        echo "----- $j output (last 60 lines) -----"
        tail -n 60 "$TMP/$j.log"
        echo "-------------------------------------"
        failed="$failed $j"
      fi
    else
      pending=$((pending + 1))
    fi
  done
  [ -n "$failed" ] && break
  [ "$pending" -eq 0 ] && break
  sleep 0.5
done

if [ -n "$failed" ]; then
  for p in ${PIDS[@]+"${PIDS[@]}"}; do kill_tree "$p"; done
  wait 2>/dev/null
  info "push blocked by:${failed} (total ${SECONDS}s). Fix it, or skip with: git push --no-verify"
  exit 1
fi
wait 2>/dev/null
info "all checks passed (total ${SECONDS}s)"
