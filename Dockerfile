FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @docker-update-panel/web build \
  && pnpm --filter @docker-update-panel/server build \
  && pnpm prune --prod

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=25173 \
    WEB_DIST=/app/apps/web/dist
COPY --from=builder /app /app
WORKDIR /app/apps/server
EXPOSE 25173
CMD ["node", "dist/index.js"]
