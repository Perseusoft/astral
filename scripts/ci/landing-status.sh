#!/usr/bin/env bash
# Checks the landing's HTTP status codes (#157) against the built site, served
# by the real apps/landing/nginx.conf in a container.
#   scripts/ci/landing-status.sh [--no-build]
# Skips (exit 0) when Docker is not available. Needs curl.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIST="$ROOT/apps/landing/dist"
CONF="$ROOT/apps/landing/nginx.conf"

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "SKIP: Docker is not available; the landing status check needs it to run nginx.conf"
  exit 0
fi

if [ "${1:-}" != "--no-build" ]; then
  (cd "$ROOT" && pnpm --filter @astral/landing build >/dev/null)
fi
[ -f "$DIST/404.html" ] || { echo "FAIL: $DIST/404.html missing (build first)"; exit 1; }

NAME="astral-landing-status-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$NAME" -p 127.0.0.1::58420 \
  -v "$CONF":/etc/nginx/conf.d/default.conf:ro \
  -v "$DIST":/usr/share/nginx/html:ro nginx:alpine >/dev/null
PORT="$(docker port "$NAME" 58420/tcp | head -1 | sed 's/.*://')"
BASE="http://127.0.0.1:$PORT"

for _ in $(seq 1 30); do
  curl -fs "$BASE/health" >/dev/null 2>&1 && break
  sleep 0.2
done

fail=0
printf '%-8s %-8s %s\n' EXPECTED GOT PATH
check() { # expected path [curl args...]
  local want="$1" path="$2"; shift 2
  local got
  got="$(curl -s -o /dev/null -w '%{http_code}' --path-as-is "$@" "$BASE$path")"
  printf '%-8s %-8s %s\n' "$want" "$got" "$path"
  [ "$got" = "$want" ] || fail=1
}

ASSET="$(cd "$DIST" && ls _astro/* | head -1)"
check 200 /
check 200 /docs
check 200 /docs.md
check 200 /docs -H 'Accept: text/markdown'
check 200 /.well-known/uadp.json
check 200 /uadp/v1/downloads.json
check 200 "/$ASSET"
for p in /nope-xyz /.env /.git/config /wp-login.php /privatekey.key /docs/.env /.well-known/.env /%2e%65nv /_astro/missing.js /uadp/v1/nope; do
  check 404 "$p"
done

# The 404 body is the 404 page and carries the security headers.
HDRS="$(curl -si "$BASE/nope-xyz")"
echo "$HDRS" | grep -q '^HTTP/1.1 404' || { echo "FAIL: /nope-xyz is not a 404"; fail=1; }
echo "$HDRS" | grep -q 'Nothing here' || { echo "FAIL: 404 body is not the 404 page"; fail=1; }
for h in x-frame-options x-content-type-options referrer-policy permissions-policy strict-transport-security content-security-policy; do
  echo "$HDRS" | grep -qi "^$h:" || { echo "FAIL: 404 lacks header $h"; fail=1; }
done
# The home page must not be what an unknown path returns.
[ "$(curl -s "$BASE/nope-xyz" | cmp -s - "$DIST/index.html" && echo same)" = same ] && { echo "FAIL: 404 body equals home"; fail=1; }

if [ "$fail" = 0 ]; then echo "OK: landing status codes"; else echo "FAILED"; exit 1; fi
