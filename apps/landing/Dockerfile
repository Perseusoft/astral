FROM node:20-slim AS build
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /app

# Copy workspace root files for pnpm
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/landing/package.json apps/landing/
COPY packages/astral-ui/package.json packages/astral-ui/

# Install dependencies
RUN pnpm install --frozen-lockfile --filter @astral/landing...

# Copy source and build
COPY apps/landing/ apps/landing/
COPY packages/astral-ui/ packages/astral-ui/
ARG PUBLIC_GA_MEASUREMENT_ID
ENV PUBLIC_GA_MEASUREMENT_ID=$PUBLIC_GA_MEASUREMENT_ID
RUN cd apps/landing && pnpm build

# Production image
FROM nginx:alpine
COPY apps/landing/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/landing/dist /usr/share/nginx/html
EXPOSE 58420
CMD ["nginx", "-g", "daemon off;"]
