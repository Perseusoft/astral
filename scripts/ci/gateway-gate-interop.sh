#!/usr/bin/env bash
# The gateway gate, end to end: the REAL desktop signer (apps/desktop/src-tauri,
# gateway_auth) against the REAL gateway (packages/astral-gateway) and the REAL
# Sentinel (packages/astral-sentinel), both started here as Bun processes on
# loopback in their strictest posture:
#
#   GATEWAY_SIG_MODE=required  GATEWAY_INSTALL_MODE=required  GATEWAY_INSTALL_POP=required
#   SENTINEL_SIG_MODE=required
#
# The contract is GATE_SPEC.md (astral-gw/2). The Rust half is the #[ignore]d
# test `gateway_auth::interop`, which prints one PASS line per step.
#
# Safe by construction: loopback only, free ports, a temporary metering
# database and HOME, an in-memory keychain in the test, no provider key (the
# provider chain is empty, so no provider is ever contacted), no `.env` read.
# The app key is generated per run; nothing secret is written to the repo.
# Sentinel connects to Postgres lazily and the routes under test never use it,
# so DATABASE_URL points at a closed port.
#
# Usage (repo root):  scripts/ci/gateway-gate-interop.sh
# Override the cargo command with GATE_INTEROP_CARGO, e.g. "rustup run 1.99.1 cargo".
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
read -ra CARGO <<<"${GATE_INTEROP_CARGO:-cargo}"

TMP="$(mktemp -d)"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  done
  rm -rf "$TMP"
}
trap cleanup EXIT

free_port() { node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
rand_hex() { node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))'; }

GW_PORT="$(free_port)"
SE_PORT="$(free_port)"
APP_KEY="$(rand_hex)"      # 48 chars, per run
JWT="$(rand_hex)$(rand_hex)"
KID=t1

wait_for() { # url log
  for _ in $(seq 1 100); do
    curl -fs -o /dev/null "$1" && return 0
    sleep 0.2
  done
  echo "FAIL: $1 did not come up"; cat "$2"; exit 1
}

echo "== starting the real gateway on 127.0.0.1:$GW_PORT (strict posture)"
(
  cd packages/astral-gateway
  exec env -i PATH="$PATH" HOME="$TMP" \
    NODE_ENV=development \
    GATEWAY_PORT="$GW_PORT" \
    GATEWAY_METERING_DB="$TMP/metering.db" \
    JWT_SECRET="$JWT" \
    LLM_PROVIDER_CHAIN="" \
    GATEWAY_API_KEYS="$KID:$APP_KEY" \
    GATEWAY_SIG_MODE=required \
    GATEWAY_INSTALL_MODE=required \
    GATEWAY_INSTALL_POP=required \
    GATEWAY_ENROLL_PER_IP_DAY=50 \
    bun --no-env-file run src/index.ts
) >"$TMP/gateway.log" 2>&1 &
PIDS+=($!)

echo "== starting the real Sentinel on 127.0.0.1:$SE_PORT (SENTINEL_SIG_MODE=required)"
(
  cd packages/astral-sentinel
  exec env -i PATH="$PATH" HOME="$TMP" \
    SENTINEL_PORT="$SE_PORT" \
    JWT_SECRET="$JWT" \
    DATABASE_URL="postgres://127.0.0.1:1/none" \
    SENTINEL_APP_KEYS="$KID:$APP_KEY" \
    SENTINEL_SIG_MODE=required \
    bun --no-env-file run src/index.ts
) >"$TMP/sentinel.log" 2>&1 &
PIDS+=($!)

wait_for "http://127.0.0.1:$GW_PORT/health" "$TMP/gateway.log"
wait_for "http://127.0.0.1:$SE_PORT/health" "$TMP/sentinel.log"
grep -E "\[(sig|install)" "$TMP/gateway.log" | head -5 || true

# The webview sends the three proof headers cross-origin, so the preflight must allow them.
ALLOWED="$(curl -si -X OPTIONS "http://127.0.0.1:$GW_PORT/v1/llm" \
  -H "Origin: http://localhost:1420" -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type,x-gateway-sig,x-astral-install,x-astral-install-sig" \
  | tr -d '\r' | grep -i '^access-control-allow-headers:' || true)"
for h in x-gateway-sig x-astral-install x-astral-install-sig; do
  grep -qi "$h" <<<"$ALLOWED" || { echo "FAIL: the CORS preflight does not allow $h: $ALLOWED"; exit 1; }
done
echo "PASS 0 the gateway's CORS preflight allows the three proof headers"

echo "== running the real Rust signer (gateway_auth::interop)"
status=0
HOME="${HOME}" \
GATE_INTEROP_GATEWAY_URL="http://127.0.0.1:$GW_PORT" \
GATE_INTEROP_SENTINEL_URL="http://127.0.0.1:$SE_PORT" \
ASTRAL_GATEWAY_APP_KEY="$APP_KEY" \
ASTRAL_GATEWAY_APP_KID="$KID" \
CARGO_INCREMENTAL="${CARGO_INCREMENTAL:-0}" \
  "${CARGO[@]}" test -p astral-desktop --lib gateway_auth::interop -- --ignored --nocapture --test-threads=1 \
  2>&1 | tee "$TMP/rust.log" | grep -E "^(PASS|test |running|thread|assertion|  left|  right)|panicked|error(\[|:)" || status=$?
grep -q "test result: ok. 1 passed" "$TMP/rust.log" || { echo "FAIL: the interop test did not pass"; tail -40 "$TMP/rust.log"; echo "--- gateway log"; tail -20 "$TMP/gateway.log"; exit 1; }
echo "OK: the real signer is accepted by the real gateway and Sentinel, and unsigned callers are refused"
