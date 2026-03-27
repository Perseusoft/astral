FROM oven/bun:1-alpine
WORKDIR /app

COPY packages/astral-gateway/package.json .
RUN bun install --production

COPY packages/astral-gateway/src/ src/

ENV GATEWAY_PORT=47893
EXPOSE 47893
CMD ["bun", "run", "src/index.ts"]
