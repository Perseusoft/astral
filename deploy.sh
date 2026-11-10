#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

echo "╔══════════════════════════════════════════════╗"
echo "║         Astral Deploy (Docker)               ║"
echo "╚══════════════════════════════════════════════╝"
echo ""

# NOTE: every container below publishes its port on 127.0.0.1 only. A bare
# "-p <port>:<port>" binds 0.0.0.0 and exposes the service directly to the
# public internet, bypassing the Cloudflare tunnel. The cloudflared tunnels on
# this host run with network_mode: host, so loopback binding is transparent
# to them. Do not "simplify" these back to bare port mappings.

# ─── Check Docker ────────────────────────────────────────────────────────
if ! command -v docker &>/dev/null; then
  echo "ERROR: docker is not installed"
  exit 1
fi

# ─── Check gateway .env ──────────────────────────────────────────────────
if [ ! -f "$ROOT_DIR/packages/astral-gateway/.env" ]; then
  echo "WARNING: packages/astral-gateway/.env not found"
  cp "$ROOT_DIR/packages/astral-gateway/.env.example" \
     "$ROOT_DIR/packages/astral-gateway/.env"
  echo ""
  echo ">>> EDIT packages/astral-gateway/.env with your LLM API key <<<"
  echo ">>> Then run ./deploy.sh again <<<"
  exit 1
fi

# ─── Check sentinel .env ─────────────────────────────────────────────────
# astral-sentinel fails closed: src/config.ts throws at import time if
# JWT_SECRET is missing, under 32 chars, or left at the published placeholder,
# and src/db/index.ts throws if DATABASE_URL is unset. The container will
# crash-loop until both are real values — that is intentional, not a bug.
if [ ! -f "$ROOT_DIR/packages/astral-sentinel/.env" ]; then
  echo "WARNING: packages/astral-sentinel/.env not found"
  cp "$ROOT_DIR/packages/astral-sentinel/.env.example" \
     "$ROOT_DIR/packages/astral-sentinel/.env"
  echo ""
  echo ">>> EDIT packages/astral-sentinel/.env — JWT_SECRET and DATABASE_URL <<<"
  echo ">>> Then run ./deploy.sh again <<<"
  exit 1
fi

# ─── Ensure Playwright Chromium is installed on host ─────────────────────
PW_CACHE="${HOME}/.cache/ms-playwright"
if [ ! -d "$PW_CACHE" ] || [ -z "$(ls -A "$PW_CACHE" 2>/dev/null)" ]; then
  echo "[pre] Installing Playwright Chromium on host..."
  npx playwright install --with-deps chromium
else
  echo "[pre] Playwright Chromium already installed at $PW_CACHE"
fi

# ─── Stop existing ───────────────────────────────────────────────────────
echo "[1/5] Stopping existing containers..."
docker rm -f astral-landing astral-gateway astral-playground astral-sentinel astral-prism astral-valkey 2>/dev/null || true

# The gateway reaches prism-service and Valkey by container name, which needs
# a user-defined network (the default bridge has no name resolution). Same
# names as in packages/astral-gateway/docker-compose.yml, so either deployment
# path produces the same topology.
docker network create astral 2>/dev/null || true

# ─── Build all 4 images ─────────────────────────────────────────────────
echo "[2/5] Building astral-landing (nginx:58420)..."
docker build \
  --build-arg PUBLIC_GA_MEASUREMENT_ID="${PUBLIC_GA_MEASUREMENT_ID:-G-0ESLGYLRJG}" \
  -f apps/landing/Dockerfile -t astral-landing . 2>&1 | tail -3

echo "[3/5] Building astral-gateway (bun:47893)..."
docker build -f packages/astral-gateway/Dockerfile -t astral-gateway . 2>&1 | tail -3

echo "[3b/5] Building astral-prism (rust:47894, internal)..."
docker build -f crates/prism-service/Dockerfile -t astral-prism . 2>&1 | tail -3

echo "[4/5] Building astral-playground (nginx:39172)..."
docker build -f apps/desktop/Dockerfile.web -t astral-playground . 2>&1 | tail -3

# --target runtime skips the `migrate` stage. Migrations are never run here —
# use the deploy-sentinel workflow with run_migrations=true, or:
#   docker compose -f packages/astral-sentinel/docker-compose.yml \
#     --profile migrate run --rm astral-sentinel-migrate
echo "[5/5] Building astral-sentinel (bun:4009)..."
docker build --target runtime -f packages/astral-sentinel/Dockerfile -t astral-sentinel . 2>&1 | tail -3

# ─── Start all 4 containers ─────────────────────────────────────────────
echo ""
echo "Starting containers..."

docker run -d \
  --name astral-landing \
  --restart unless-stopped \
  -p 127.0.0.1:58420:58420 \
  astral-landing

# The astral-gateway-metering volume holds the spend ledger (monthly total +
# per-device counters). Without it the SQLite file sits in the container's
# writable layer and is destroyed on every redeploy, resetting the month's
# spend to zero and making GATEWAY_MONTHLY_BUDGET_USD defeatable by
# redeploying. The mount covers the DIRECTORY because SQLite runs in WAL mode
# and keeps -wal/-shm sidecar files next to the database. Same volume name and
# same path as packages/astral-gateway/docker-compose.yml, so both deployment
# paths share one ledger. `-e` overrides any GATEWAY_METERING_DB in .env.
# Shared derivation cache (Flexibility §24.8). Neither container publishes a
# port: the gateway is their only caller, over the `astral` network, and
# carries the signature check and rate limit for them. Valkey keeps nothing on
# disk on purpose — every entry is reproducible from its URL.
docker run -d \
  --name astral-valkey \
  --restart unless-stopped \
  --network astral \
  valkey/valkey:8-alpine \
  valkey-server --maxmemory 64mb --maxmemory-policy allkeys-lru --save "" --appendonly no

docker run -d \
  --name astral-prism \
  --restart unless-stopped \
  --network astral \
  -e PRISM_BIND=0.0.0.0:47894 \
  -e VALKEY_URL=redis://astral-valkey:6379/0 \
  astral-prism

# Idempotent: hand the metering volume to the gateway's unprivileged user. A
# volume created by the old root image is root-owned and SQLite could not open
# its database. GATEWAY_UID must match the uid in packages/astral-gateway/Dockerfile
# (useradd --uid 10001).
GATEWAY_UID=10001
# Uses the image built above (Debian, `chown` on PATH), as root: no `alpine` pull.
docker run --rm --user 0 --entrypoint chown -v astral-gateway-metering:/v astral-gateway -R "${GATEWAY_UID}:${GATEWAY_UID}" /v

# The gateway runs as uid 10001 (not root) and the image sets
# PLAYWRIGHT_BROWSERS_PATH=/ms-playwright, so the host cache is mounted there.
# (The metering volume must be owned by 10001: see packages/astral-gateway/Dockerfile.)
docker run -d \
  --name astral-gateway \
  --restart unless-stopped \
  --network astral \
  --env-file "$ROOT_DIR/packages/astral-gateway/.env" \
  -e GATEWAY_PORT=47893 \
  -e GATEWAY_METERING_DB=/var/lib/astral-gateway/metering.sqlite \
  -e PRISM_SERVICE_URL=http://astral-prism:47894 \
  -p 127.0.0.1:47893:47893 \
  --add-host=host.docker.internal:host-gateway \
  -v astral-gateway-metering:/var/lib/astral-gateway \
  -v "${PW_CACHE}:/ms-playwright:ro" \
  astral-gateway

docker run -d \
  --name astral-playground \
  --restart unless-stopped \
  -p 127.0.0.1:39172:39172 \
  astral-playground

# Sentinel is the one service started via compose rather than `docker run`.
# It now depends on the astral-postgres service defined in the same compose
# file, and a bare `docker run` cannot express "wait until the database
# healthcheck passes" — src/db/index.ts connects at import time, so starting
# early is a crash-loop. Compose brings up Postgres, waits for pg_isready,
# then starts Sentinel. The `migrate` profile is not named here, so the
# migration runner stays opt-in and does not start.
# Note: compose builds and tags its own sentinel image from the `runtime`
# target; the image built in step [5/5] is kept for manual `docker run` use.
docker compose -f "$ROOT_DIR/packages/astral-sentinel/docker-compose.yml" \
  up -d astral-postgres astral-sentinel

# ─── Verify ──────────────────────────────────────────────────────────────
sleep 4

LANDING_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:58420/health 2>/dev/null || echo "000")
GATEWAY_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:47893/health 2>/dev/null || echo "000")
PLAYGROUND_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:39172/ 2>/dev/null || echo "000")
SENTINEL_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:4009/health 2>/dev/null || echo "000")
# Internal only, so asked from inside the container rather than from the host.
PRISM_OK=$(docker exec astral-prism curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:47894/health 2>/dev/null || echo "000")

echo ""
echo "╔════════════════════════════════════════════════════════════════╗"
echo "║  Container            Port    Status                          ║"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║  astral-landing       58420   $([ "$LANDING_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-gateway       47893   $([ "$GATEWAY_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-playground    39172   $([ "$PLAYGROUND_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-sentinel       4009   $([ "$SENTINEL_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-prism         47894   $([ "$PRISM_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")  (internal, + valkey)     ║"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║                                                                ║"
echo "║  All ports bound to 127.0.0.1 — public access via tunnel only. ║"
echo "║                                                                ║"
echo "║  Cloudflare Tunnel:                                            ║"
echo "║  astral.perseusoft.tech         → http://localhost:58420       ║"
echo "║  astral-gateway.perseusoft.tech → http://localhost:47893       ║"
echo "║  playground.perseusoft.tech     → http://localhost:39172       ║"
echo "║  sentinel.perseusoft.tech       → http://localhost:4009        ║"
echo "║                                                                ║"
echo "╚════════════════════════════════════════════════════════════════╝"
echo ""
echo "If astral-sentinel is DOWN, check: docker logs astral-sentinel"
echo "It refuses to start without a valid JWT_SECRET (>=32 chars, not the"
echo "placeholder) and a DATABASE_URL in packages/astral-sentinel/.env."
echo "Postgres runs as astral-postgres in the sentinel compose file and needs"
echo "POSTGRES_DB / POSTGRES_USER / POSTGRES_PASSWORD in that same .env."
echo ""
echo "The gateway's spend ledger lives in the named volume astral-gateway-metering"
echo "and survives container removal. Delete it only to wipe the month's spend:"
echo "          docker volume rm astral-gateway-metering"
echo ""
echo "To stop:  docker rm -f astral-landing astral-gateway astral-playground astral-prism astral-valkey"
echo "          docker compose -f packages/astral-sentinel/docker-compose.yml down"
echo "          (add -v to that last one only to destroy the Postgres volume)"
