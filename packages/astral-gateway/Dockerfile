FROM oven/bun:1-debian AS base
WORKDIR /app


# Install Playwright system dependencies (Chromium needs these on Debian)
RUN apt-get update && apt-get install -y --no-install-recommends \
    wget ca-certificates fonts-liberation libasound2 libatk-bridge2.0-0 \
    libatk1.0-0 libcups2 libdbus-1-3 libdrm2 libgbm1 libgtk-3-0 \
    libnspr4 libnss3 libx11-xcb1 libxcomposite1 libxdamage1 libxfixes3 \
    libxrandr2 libxshmfence1 xdg-utils \
    && rm -rf /var/lib/apt/lists/*

# Copy uadp-core (local dependency)
COPY packages/uadp-core/ packages/uadp-core/

# Copy gateway source
COPY packages/astral-gateway/package.json packages/astral-gateway/
COPY packages/astral-gateway/src/ packages/astral-gateway/src/

# Install uadp-core's own deps (zod). `bun install` in the gateway links
# ../uadp-core by path but does NOT install its dependencies, so importing
# uadp-core failed at runtime with "Unexpected while resolving package 'zod'".
WORKDIR /app/packages/uadp-core
RUN bun install --production

# Patch workspace:* to relative path for Docker (bun can't resolve pnpm workspaces)
WORKDIR /app/packages/astral-gateway
RUN sed -i 's|"workspace:\*"|"file:../uadp-core"|g' package.json && bun install --production

# Playwright Chromium is mounted from the host at runtime (read-only), at
# /ms-playwright — NOT under /root, because the process no longer runs as root
# and cannot read it. deploy.sh must mount it there:
#   -v "${HOME}/.cache/ms-playwright:/ms-playwright:ro"
# To install on the host: npx playwright install --with-deps chromium
# Without the mount the browser fallback fails and is reported as a failed
# extraction; everything else is unaffected.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Run as an unprivileged user. The metering volume mount point is created and
# owned by it so a NEW named volume inherits the ownership. A volume that
# already exists is root-owned: run once
#   docker run --rm -v astral-gateway-metering:/v alpine chown -R 10001:10001 /v
# before deploying this image, or SQLite cannot write and the gateway exits.
#
# Chromium still launches with --no-sandbox (agent/browser-pool.ts): the
# namespace sandbox needs CAP_SYS_ADMIN or a custom seccomp profile that this
# image does not have. Do NOT widen the container to get it; set
# GATEWAY_BROWSER_FALLBACK=false, or run the browser in a separate container.
RUN groupadd --gid 10001 astral \
    && useradd --uid 10001 --gid astral --create-home --shell /usr/sbin/nologin astral \
    && mkdir -p /var/lib/astral-gateway /ms-playwright \
    && chown -R astral:astral /var/lib/astral-gateway
USER astral

ENV GATEWAY_PORT=47893
EXPOSE 47893
CMD ["bun", "run", "src/index.ts"]
