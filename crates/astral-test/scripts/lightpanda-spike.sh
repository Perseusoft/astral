#!/usr/bin/env bash
# Lightpanda spike for astral-test (#37): does the `lite` engine run the
# DevLab saved tests like the `cdp` engine does, and at what cost?
#
# Needs Lightpanda ALREADY INSTALLED by you (this script never downloads it):
#   lightpanda on PATH, or ASTRAL_LIGHTPANDA=/path/to/lightpanda
# Optional: a Chrome/Chromium/Edge for the cdp baseline, node >= 20 for DevLab.
#
# Usage (from the repo root):
#   crates/astral-test/scripts/lightpanda-spike.sh [OUT_DIR]
#
# Writes OUT_DIR (default ./lightpanda-spike):
#   probe-lite.json   doctor --probe: every CDP capability, ok / warn / fail
#   run-lite.ndjson   the fixture's six tests on lite (4 should pass, 2 fail on purpose)
#   run-cdp.ndjson    the same on cdp, for comparison (when Chrome is present)
#   summary.txt       statuses side by side, wall time, peak RSS of the process tree
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="${1:-$PWD/lightpanda-spike}"
FIXTURE="$ROOT/crates/astral-test/fixtures/devlab-ci"
mkdir -p "$OUT"

if [[ -z "${ASTRAL_LIGHTPANDA:-}" ]] && ! command -v lightpanda >/dev/null 2>&1; then
  echo "Lightpanda is not installed: put lightpanda on PATH or set ASTRAL_LIGHTPANDA (https://lightpanda.io)." >&2
  exit 3
fi

cargo build --release -p astral-test --manifest-path "$ROOT/Cargo.toml"
BIN="$ROOT/target/release/astral-test"

DEVLAB_PID=""
if ! curl -fs -o /dev/null http://127.0.0.1:4555/login; then
  node "$ROOT/tools/devlab/server.mjs" >"$OUT/devlab.log" 2>&1 &
  DEVLAB_PID=$!
  for _ in $(seq 1 50); do curl -fs -o /dev/null http://127.0.0.1:4555/login && break; sleep 0.1; done
fi
trap '[[ -n "$DEVLAB_PID" ]] && kill "$DEVLAB_PID" 2>/dev/null || true' EXIT

# DevLab's seeded demo account; the fixture reads it as {"env": …}.
export ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='Demo1234!'

echo "== probe (lite)"
"$BIN" doctor "$FIXTURE" --engine lite --probe --json >"$OUT/probe-lite.json" || true
python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); [print("  %-4s %s: %s" % (c["level"], c["name"], c["detail"])) for c in d["checks"] if c["area"]=="probe"]' "$OUT/probe-lite.json"

{
  for engine in lite cdp; do
    if [[ "$engine" == cdp ]] && ! "$BIN" doctor "$FIXTURE" --engine cdp --json >/dev/null 2>&1; then
      echo "== cdp: no Chrome-family browser, skipped"; continue
    fi
    echo "== run ($engine)"
    python3 -I "$ROOT/crates/astral-test/scripts/measure.py" --ndjson "$OUT/run-$engine.ndjson" \
      "$BIN" run "$FIXTURE" --engine "$engine" --reporter json --reporter junit --out "$OUT/$engine"
  done
} 2>&1 | tee "$OUT/summary.txt"

echo "Done: $OUT (expected with cdp: 6 passed, 3 failed — checkout-no-errors, wrong-greeting and layout-broken fail on purpose; with lite the layout cells are skipped)."
