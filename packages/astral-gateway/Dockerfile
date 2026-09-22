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

# Playwright Chromium is mounted from the host at runtime via deploy.sh
# (-v /root/.cache/ms-playwright:/root/.cache/ms-playwright)
# To install on the host: npx playwright install --with-deps chromium

ENV GATEWAY_PORT=47893
EXPOSE 47893
CMD ["bun", "run", "src/index.ts"]
