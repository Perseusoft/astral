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

# ─── Check .env files ───────────────────────────────────────────────────
if [ ! -f "$ROOT_DIR/packages/astral-gateway/.env" ]; then
  echo "WARNING: packages/astral-gateway/.env not found"
  cp "$ROOT_DIR/packages/astral-gateway/.env.example" \
     "$ROOT_DIR/packages/astral-gateway/.env"
  echo ""
  echo ">>> EDIT packages/astral-gateway/.env with your LLM API key <<<"
  echo ">>> Then run ./deploy.sh again <<<"
  exit 1
fi

if [ ! -f "$ROOT_DIR/packages/uadp-scraper/.env" ]; then
  echo "WARNING: packages/uadp-scraper/.env not found — creating from example"
  cp "$ROOT_DIR/packages/uadp-scraper/.env.example" \
     "$ROOT_DIR/packages/uadp-scraper/.env"
  echo ">>> EDIT packages/uadp-scraper/.env with LASTFM_API_KEY etc. <<<"
fi

# ─── Stop existing ───────────────────────────────────────────────────────
echo "[1/7] Stopping existing containers..."
docker rm -f astral-landing astral-gateway astral-playground astral-scraper rsshub 2>/dev/null || true

# ─── Docker networks ─────────────────────────────────────────────────────
# astral-net: internal network for astral containers to talk to each other.
# perseusoft-mongodb-network: external network managed by the MongoDB
#   docker-compose. Containers that need Mongo join this network.
docker network create astral-net 2>/dev/null || true

# Verify the MongoDB network exists
if docker network inspect perseusoft-mongodb-network &>/dev/null; then
  echo "[✓] perseusoft-mongodb-network found"
else
  echo "[!] perseusoft-mongodb-network not found — MongoDB containers won't connect"
  echo "    Make sure MongoDB docker-compose is running first."
fi

# ─── RSSHub (Twitter/X RSS without API key) ─────────────────────────────
echo "[2/7] Starting RSSHub (Twitter RSS proxy)..."
if ! docker ps --format '{{.Names}}' | grep -q '^rsshub$'; then
  docker run -d \
    --name rsshub \
    --network astral-net \
    --restart unless-stopped \
    -p 1200:1200 \
    diygod/rsshub 2>&1 | tail -1
else
  docker network connect astral-net rsshub 2>/dev/null || true
  echo "  (already running, ensured on astral-net)"
fi

# ─── Build all images ───────────────────────────────────────────────────
echo "[3/7] Building astral-landing (nginx:58420)..."
docker build \
  --build-arg PUBLIC_GA_MEASUREMENT_ID="${PUBLIC_GA_MEASUREMENT_ID:-G-0ESLGYLRJG}" \
  -f apps/landing/Dockerfile -t astral-landing . 2>&1 | tail -3

echo "[4/7] Building astral-gateway (bun:47893)..."
docker build -f packages/astral-gateway/Dockerfile -t astral-gateway . 2>&1 | tail -3

echo "[5/7] Building astral-playground (nginx:39172)..."
docker build -f apps/desktop/Dockerfile.web -t astral-playground . 2>&1 | tail -3

echo "[6/7] Building uadp-scraper..."
docker build -f packages/uadp-scraper/Dockerfile -t astral-scraper . 2>&1 | tail -3

# ─── Start all containers ───────────────────────────────────────────────
echo ""
echo "[7/7] Starting containers..."

docker run -d \
  --name astral-landing \
  --network astral-net \
  --restart unless-stopped \
  -p 58420:58420 \
  astral-landing

docker run -d \
  --name astral-gateway \
  --network astral-net \
  --restart unless-stopped \
  --env-file "$ROOT_DIR/packages/astral-gateway/.env" \
  -e GATEWAY_PORT=47893 \
  -p 47893:47893 \
  astral-gateway
# Gateway may need Mongo in the future
docker network connect perseusoft-mongodb-network astral-gateway 2>/dev/null || true

docker run -d \
  --name astral-playground \
  --network astral-net \
  --restart unless-stopped \
  -p 39172:39172 \
  astral-playground

docker run -d \
  --name astral-scraper \
  --network astral-net \
  --restart unless-stopped \
  --env-file "$ROOT_DIR/packages/uadp-scraper/.env" \
  astral-scraper
# Scraper needs Mongo to write scraped data
docker network connect perseusoft-mongodb-network astral-scraper 2>/dev/null || true

# ─── Verify ──────────────────────────────────────────────────────────────
sleep 4

LANDING_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:58420/health 2>/dev/null || echo "000")
GATEWAY_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:47893/health 2>/dev/null || echo "000")
PLAYGROUND_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:39172/ 2>/dev/null || echo "000")
RSSHUB_OK=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:1200/ 2>/dev/null || echo "000")
SCRAPER_OK=$(docker ps --filter name=astral-scraper --format '{{.Status}}' | grep -q "Up" && echo "UP" || echo "DOWN")

echo ""
echo "╔════════════════════════════════════════════════════════════════╗"
echo "║  Container            Port    Status                          ║"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║  astral-landing       58420   $([ "$LANDING_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-gateway       47893   $([ "$GATEWAY_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-playground    39172   $([ "$PLAYGROUND_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  rsshub               1200    $([ "$RSSHUB_OK" = "200" ] && echo "✓ UP  " || echo "✗ DOWN")                          ║"
echo "║  astral-scraper       cron    ✓ $SCRAPER_OK                            ║"
echo "╠════════════════════════════════════════════════════════════════╣"
echo "║                                                                ║"
echo "║  Cloudflare Tunnel:                                            ║"
echo "║  astral.perseusoft.tech         → http://localhost:58420       ║"
echo "║  astral-gateway.perseusoft.tech → http://localhost:47893       ║"
echo "║  playground.perseusoft.tech     → http://localhost:39172       ║"
echo "║                                                                ║"
echo "║  Scraper writes to MongoDB (astral_uadp)                      ║"
echo "║  Cron: daily at 3am UTC — or manual: bun run scrape           ║"
echo "║                                                                ║"
echo "╚════════════════════════════════════════════════════════════════╝"
echo ""
echo "To stop all:  docker rm -f astral-landing astral-gateway astral-playground astral-scraper rsshub"
