#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

echo "╔══════════════════════════════════════════════╗"
echo "║         Astral Deploy (Docker)               ║"
echo "╚══════════════════════════════════════════════╝"
echo ""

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

# ─── Ensure Playwright Chromium is installed on host ─────────────────────
PW_CACHE="${HOME}/.cache/ms-playwright"
if [ ! -d "$PW_CACHE" ] || [ -z "$(ls -A "$PW_CACHE" 2>/dev/null)" ]; then
  echo "[pre] Installing Playwright Chromium on host..."
  npx playwright install --with-deps chromium
else
  echo "[pre] Playwright Chromium already installed at $PW_CACHE"
fi

# ─── Stop existing ───────────────────────────────────────────────────────
echo "[1/4] Stopping existing containers..."
docker rm -f astral-landing astral-gateway astral-playground 2>/dev/null || true

# ─── Build all 3 images ─────────────────────────────────────────────────
echo "[2/4] Building astral-landing (nginx:58420)..."
docker build \
  --build-arg PUBLIC_GA_MEASUREMENT_ID="${PUBLIC_GA_MEASUREMENT_ID:-G-0ESLGYLRJG}" \
  -f apps/landing/Dockerfile -t astral-landing . 2>&1 | tail -3

echo "[3/4] Building astral-gateway (bun:47893)..."
docker build -f packages/astral-gateway/Dockerfile -t astral-gateway . 2>&1 | tail -3

echo "[4/4] Building astral-playground (nginx:39172)..."
docker build -f apps/desktop/Dockerfile.web -t astral-playground . 2>&1 | tail -3

# ─── Start all 3 containers ─────────────────────────────────────────────
echo ""
echo "Starting containers..."

docker run -d \
  --name astral-landing \
  --restart unless-stopped \
  -p 58420:58420 \
  astral-landing

docker run -d \
  --name astral-gateway \
  --restart unless-stopped \
  --env-file "$ROOT_DIR/packages/astral-gateway/.env" \
  -e GATEWAY_PORT=47893 \
  -p 47893:47893 \
  --add-host=host.docker.internal:host-gateway \
  -v "${PW_CACHE}:/root/.cache/ms-playwright:ro" \
  astral-gateway

docker run -d \
  --name astral-playground \
  --restart unless-stopped \
  -p 39172:39172 \
  astral-playground

# ─── Verify ──────────────────────────────────────────────────────────────
sleep 4

LANDING_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:58420/health 2>/dev/null || echo "000")
GATEWAY_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:47893/health 2>/dev/null || echo "000")
PLAYGROUND_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:39172/ 2>/dev/null || echo "000")

echo ""
echo "╔════════════════════════════════════════════════════════════════╗"
echo "║  Container            Port    Status                          ║"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║  astral-landing       58420   $([ "$LANDING_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-gateway       47893   $([ "$GATEWAY_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-playground    39172   $([ "$PLAYGROUND_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║                                                                ║"
echo "║  Cloudflare Tunnel:                                            ║"
echo "║  astral.perseusoft.tech         → http://localhost:58420       ║"
echo "║  astral-gateway.perseusoft.tech → http://localhost:47893       ║"
echo "║  playground.perseusoft.tech     → http://localhost:39172       ║"
echo "║                                                                ║"
echo "╚════════════════════════════════════════════════════════════════╝"
echo ""
echo "To stop:  docker rm -f astral-landing astral-gateway astral-playground"
