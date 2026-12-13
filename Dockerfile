# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Stage 1 — build
# ---------------------------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app

# Dependency layer first for better cache reuse.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---------------------------------------------------------------------------
# Stage 2 — runtime (non-root, minimal)
# ---------------------------------------------------------------------------
FROM node:22-alpine AS runtime

RUN apk add --no-cache tini git \
  && addgroup -S app && adduser -S app -G app

ENV NODE_ENV=production \
    REPO_ROOT=/workspace \
    LOG_LEVEL=info \
    ALLOW_WRITE=false

WORKDIR /app

COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app package.json ./
COPY --chown=app:app README.md SECURITY.md ./

# Scan root mounted by docker-compose / the operator.
RUN mkdir -p /workspace && chown app:app /workspace
VOLUME ["/workspace"]

USER app
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node dist/index.js --selftest >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/sbin/tini", "--", "node", "dist/index.js"]
CMD []
