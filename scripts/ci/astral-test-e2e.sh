#!/usr/bin/env bash
# The `e2e-runner` CI job, runnable as-is on a developer machine:
# astral-test against DevLab with the machine's own Chrome (cdp engine).
#
# Usage (from anywhere):
#   ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='Demo1234!' \
#     scripts/ci/astral-test-e2e.sh <path/to/astral-test[.exe]> [OUT_DIR]
#
# 1. starts DevLab on :4555 unless it already answers there;
# 2. `astral-test doctor --engine cdp --probe`: finds Chrome and walks every
#    CDP capability a run uses, so an engine problem is reported as one (exit
#    3, with the failing capability) rather than as six test failures;
# 3. `astral-test run` of the fixture's `smoke` collection (4 tests, all
#    expected to pass) with the JUnit and pretty reporters.
#
# OUT_DIR (default ./astral-test-results) gets junit.xml, one folder per test
# (report.json, report.html, screenshots), doctor.json and devlab.log.
# Exit code: astral-test's (0 passed, 1 a test failed, 2 config, 3 engine).
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <astral-test binary> [OUT_DIR]" >&2
  exit 2
fi
BIN="$1"
OUT="${2:-$PWD/astral-test-results}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FIXTURE="$ROOT/crates/astral-test/fixtures/devlab-ci"

: "${ASTRAL_TEST_DEVLAB_DEMO_PASSWORD:?set ASTRAL_TEST_DEVLAB_DEMO_PASSWORD (DevLab demo account, see tools/devlab/server.mjs SEED_USERS)}"

mkdir -p "$OUT"
# shellcheck source=scripts/ci/devlab.sh
. "$ROOT/scripts/ci/devlab.sh"
devlab_up "$OUT/devlab.log"

# The fixture's environments name DevLab at :4555. With DEVLAB_URL on another
# port (scripts/prepush.sh does this), run a copy that points at it.
DEVLAB_PORT="${DEVLAB_URL##*:}"; DEVLAB_PORT="${DEVLAB_PORT%%/*}"
if [[ "$DEVLAB_PORT" != "4555" ]]; then
  cp -R "$FIXTURE" "$OUT/fixture"
  sed -i.bak "s/:4555/:${DEVLAB_PORT}/g" "$OUT/fixture/.astral/config.json"
  rm -f "$OUT/fixture/.astral/config.json.bak"
  FIXTURE="$OUT/fixture"
fi

"$BIN" --version

echo "== doctor (cdp, probe)"
set +e
"$BIN" doctor "$FIXTURE" --engine cdp --probe --json >"$OUT/doctor.json"
doctor_rc=$?
set -e
# Human-readable either way; the JSON stays in OUT_DIR as an artifact.
"$BIN" doctor "$FIXTURE" --engine cdp || true
if [[ $doctor_rc -ne 0 ]]; then
  echo "::error::astral-test doctor --probe exited ${doctor_rc}; see doctor.json in the artifacts."
  cat "$OUT/doctor.json" || true
  exit "$doctor_rc"
fi

echo "== run (cdp, collection smoke)"
"$BIN" run "$FIXTURE" \
  --engine cdp \
  --collection smoke \
  --reporter junit \
  --reporter pretty \
  --out "$OUT"
