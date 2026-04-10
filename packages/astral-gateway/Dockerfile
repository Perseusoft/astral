FROM oven/bun:1-alpine
WORKDIR /app

# Copy uadp-core (local dependency)
COPY packages/uadp-core/ packages/uadp-core/

# Copy gateway source
COPY packages/astral-gateway/package.json packages/astral-gateway/
COPY packages/astral-gateway/src/ packages/astral-gateway/src/

# Patch workspace:* to relative path for Docker (bun can't resolve pnpm workspaces)
WORKDIR /app/packages/astral-gateway
RUN sed -i 's|"workspace:\*"|"file:../uadp-core"|g' package.json && bun install --production

ENV GATEWAY_PORT=47893
EXPOSE 47893
CMD ["bun", "run", "src/index.ts"]
