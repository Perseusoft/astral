# astral-sentinel — Bun + Elysia auth/profile service.
#
# Notes vs packages/astral-gateway/Dockerfile:
#   * No Playwright / Chromium, so no apt-get system-library block.
#   * package.json has NO "workspace:*" dependency (all deps are plain npm
#     packages), so the uadp-core copy + sed rewrite the gateway needs is
#     deliberately absent here.
#   * No secret is baked in. DATABASE_URL and JWT_SECRET are supplied at
#     runtime via env_file / -e.
#   * src/config.ts throws at import time when JWT_SECRET is missing, shorter
#     than 32 chars, or equal to the published placeholder. That is intended:
#     the container must crash-loop rather than serve forgeable JWTs. Nothing
#     below wraps, retries or `|| true`-swallows that failure.

FROM oven/bun:1-debian AS base
WORKDIR /app/packages/astral-sentinel

COPY packages/astral-sentinel/package.json ./
COPY packages/astral-sentinel/bun.lock ./

# ─── Migration image (explicit, opt-in; never runs on container start) ──────
# Includes devDependencies because drizzle-kit is a devDependency. Invoked
# only by `docker compose --profile migrate run --rm astral-sentinel-migrate`
# from the deploy workflow, gated behind a manual workflow_dispatch input.
FROM base AS migrate
RUN bun install
COPY packages/astral-sentinel/drizzle.config.ts ./
COPY packages/astral-sentinel/src/ ./src/
CMD ["bun", "run", "db:migrate"]

# ─── Runtime image (default target — must stay last) ────────────────────────
FROM base AS runtime
RUN bun install --production
COPY packages/astral-sentinel/src/ ./src/

ENV SENTINEL_PORT=4009
# Unprivileged runtime user. Sentinel writes nothing to disk (Postgres holds
# the state), so no volume ownership needs to change.
USER bun
EXPOSE 4009
CMD ["bun", "run", "src/index.ts"]
