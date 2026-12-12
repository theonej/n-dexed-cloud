# syntax=docker/dockerfile:1
# Control plane API. Built for linux/arm64 (Graviton) by the CDK app; any
# platform works for local builds.

FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 8080
# The app handles SIGTERM itself: it drains in-flight requests (streams
# included), releases its machine leases and flushes usage before exiting.
CMD ["node", "--enable-source-maps", "dist/main.js"]
