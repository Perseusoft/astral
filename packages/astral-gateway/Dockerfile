FROM oven/bun:1-alpine
WORKDIR /app

# Copy workspace root + package files for dependency resolution
COPY package.json pnpm-workspace.yaml ./
COPY packages/astral-gateway/package.json packages/astral-gateway/
COPY packages/uadp-core/package.json packages/uadp-core/

# Install dependencies
WORKDIR /app/packages/astral-gateway
RUN bun install --production

# Copy source
WORKDIR /app
COPY packages/uadp-core/ packages/uadp-core/
COPY packages/astral-gateway/src/ packages/astral-gateway/src/

WORKDIR /app/packages/astral-gateway
ENV GATEWAY_PORT=47893
EXPOSE 47893
CMD ["bun", "run", "src/index.ts"]
