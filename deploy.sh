#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

echo "╔══════════════════════════════════════════════╗"
echo "║         Astral Deploy Script                 ║"
echo "╚══════════════════════════════════════════════╝"
echo ""

# ─── Check dependencies ─────────────────────────────────────────────────
for cmd in docker; do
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
  echo "EDIT packages/astral-gateway/.env with your API keys before running again"
  exit 1
fi

# ─── Stop existing containers ───────────────────────────────────────────
echo "[1/4] Stopping existing containers..."
docker rm -f astral-landing astral-gateway 2>/dev/null || true

# ─── Build landing page ─────────────────────────────────────────────────
echo "[2/4] Building astral-landing (nginx:58420)..."
docker build \
  -f apps/landing/Dockerfile \
  -t astral-landing \
  .

# ─── Build gateway ──────────────────────────────────────────────────────
echo "[3/4] Building astral-gateway (bun:47893)..."
docker build \
  -f packages/astral-gateway/Dockerfile \
  -t astral-gateway \
  .

# ─── Start containers ───────────────────────────────────────────────────
echo "[4/4] Starting containers..."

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
  astral-gateway

# ─── Verify ─────────────────────────────────────────────────────────────
echo ""
echo "Waiting for containers to start..."
sleep 3

LANDING_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:58420/health 2>/dev/null || echo "000")
GATEWAY_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:47893/health 2>/dev/null || echo "000")

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║  astral-landing   :58420  $([ "$LANDING_OK" = "200" ] && echo "✓ UP" || echo "✗ DOWN")              ║"
echo "║  astral-gateway   :47893  $([ "$GATEWAY_OK" = "200" ] && echo "✓ UP" || echo "✗ DOWN")              ║"
echo "╠══════════════════════════════════════════════╣"
echo "║                                              ║"
echo "║  Cloudflare Tunnel:                          ║"
echo "║  astral.perseusoft.tech → :58420             ║"
echo "║  astral-gateway.perseusoft.tech → :47893     ║"
echo "║                                              ║"
echo "╚══════════════════════════════════════════════╝"
