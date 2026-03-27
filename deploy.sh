#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

echo "╔══════════════════════════════════════════════╗"
echo "║         Astral Deploy Script                 ║"
echo "╚══════════════════════════════════════════════╝"
echo ""

# ─── Check dependencies ─────────────────────────────────────────────────
for cmd in docker node pnpm; do
  if ! command -v "$cmd" &>/dev/null; then
    echo "ERROR: $cmd is not installed"
    exit 1
  fi
done

# ─── Check gateway .env ─────────────────────────────────────────────────
if [ ! -f "$ROOT_DIR/packages/astral-gateway/.env" ]; then
  echo "WARNING: packages/astral-gateway/.env not found"
  echo "Creating from .env.example..."
  cp "$ROOT_DIR/packages/astral-gateway/.env.example" \
     "$ROOT_DIR/packages/astral-gateway/.env"
  echo ""
  echo ">>> EDIT packages/astral-gateway/.env with your LLM API key <<<"
  echo ">>> Then run ./deploy.sh again <<<"
  exit 1
fi

# ─── Install dependencies ───────────────────────────────────────────────
echo "[1/6] Installing dependencies..."
pnpm install --frozen-lockfile 2>/dev/null || pnpm install

# ─── Stop existing containers/processes ─────────────────────────────────
echo "[2/6] Stopping existing services..."
docker rm -f astral-landing astral-gateway 2>/dev/null || true
lsof -ti:1420 | xargs kill -9 2>/dev/null || true
lsof -ti:47893 | xargs kill -9 2>/dev/null || true

# ─── Build & start landing page (Docker) ────────────────────────────────
echo "[3/6] Building astral-landing (nginx:58420)..."
docker build -f apps/landing/Dockerfile -t astral-landing . 2>&1 | tail -5

docker run -d \
  --name astral-landing \
  --restart unless-stopped \
  -p 58420:58420 \
  astral-landing

# ─── Build & start gateway (Docker) ─────────────────────────────────────
echo "[4/6] Building astral-gateway (bun:47893)..."
docker build -f packages/astral-gateway/Dockerfile -t astral-gateway . 2>&1 | tail -5

docker run -d \
  --name astral-gateway \
  --restart unless-stopped \
  --env-file "$ROOT_DIR/packages/astral-gateway/.env" \
  -e GATEWAY_PORT=47893 \
  -p 47893:47893 \
  astral-gateway

# ─── Start playground (Astral web frontend on :1420) ────────────────────
echo "[5/6] Starting Astral web playground (:1420)..."
cd "$ROOT_DIR/apps/desktop"
nohup pnpm dev > /tmp/astral-playground.log 2>&1 &
PLAYGROUND_PID=$!
cd "$ROOT_DIR"
echo "  Playground PID: $PLAYGROUND_PID (log: /tmp/astral-playground.log)"

# ─── Verify ─────────────────────────────────────────────────────────────
echo "[6/6] Verifying services..."
sleep 5

LANDING_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:58420/health 2>/dev/null || echo "000")
GATEWAY_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:47893/health 2>/dev/null || echo "000")
PLAYGROUND_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:1420/ 2>/dev/null || echo "000")

echo ""
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║  Service                Port    Status                      ║"
echo "╠══════════════════════════════════════════════════════════════╣"
echo "║  astral-landing         58420   $([ "$LANDING_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                      ║"
echo "║  astral-gateway         47893   $([ "$GATEWAY_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                      ║"
echo "║  astral-playground      1420    $([ "$PLAYGROUND_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                      ║"
echo "╠══════════════════════════════════════════════════════════════╣"
echo "║                                                              ║"
echo "║  Cloudflare Tunnel config:                                   ║"
echo "║  astral.perseusoft.tech         → http://localhost:58420     ║"
echo "║  astral-gateway.perseusoft.tech → http://localhost:47893     ║"
echo "║  playground.perseusoft.tech     → http://localhost:1420      ║"
echo "║                                                              ║"
echo "╚══════════════════════════════════════════════════════════════╝"
echo ""
echo "To stop everything:"
echo "  docker rm -f astral-landing astral-gateway"
echo "  kill $PLAYGROUND_PID"
