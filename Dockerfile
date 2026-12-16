# ============================================================================
# ATLAS LOGISTICS — FRONTEND DOCKERFILE (Optimized for CI/CD)
# Multi-stage: Build (Node) → Production (Nginx Alpine)
# Optimized for: CI/CD, container registries, production deployments
# ============================================================================

ARG PNPM_VERSION=11.5.1
ARG BUILDKIT_INLINE_CACHE=1

# ============================================================================
# STAGE 1: DEPENDENCIES — Install and cache pnpm dependencies
# ============================================================================
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS dependencies

ARG PNPM_VERSION

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV HUSKY=0
ENV CI=true
# Network timeouts and concurrency for large monorepo
ENV npm_config_fetch_timeout=180000
ENV npm_config_fetch_retry_mintimeout=20000
ENV npm_config_fetch_retry_maxtimeout=180000
ENV npm_config_network_timeout=180000
ENV npm_config_network_concurrency=4

# Update the checksum when changing PNPM_VERSION (keep in sync with Dockerfile.backend).
ADD --checksum=sha256:de7a5c1bed8301805183a87997fe1720cd5caefb57be838535a4bfc4a1596959 \
    https://registry.npmjs.org/pnpm/-/pnpm-${PNPM_VERSION}.tgz /tmp/pnpm.tgz

RUN apk add --no-cache git python3 make g++ && \
    mkdir -p /usr/local/lib/node_modules/pnpm && \
    tar -xzf /tmp/pnpm.tgz -C /usr/local/lib/node_modules/pnpm --strip-components=1 && \
    ln -s /usr/local/lib/node_modules/pnpm/bin/pnpm.mjs /usr/local/bin/pnpm && \
    ln -s /usr/local/lib/node_modules/pnpm/bin/pnpx.mjs /usr/local/bin/pnpx && \
    rm /tmp/pnpm.tgz && \
    pnpm --version

WORKDIR /app

# Copy only dependency manifests so the install layer is cached until dependencies change
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig*.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/frontend/package.json ./packages/frontend/package.json
COPY packages/client-sdk/package.json ./packages/client-sdk/package.json
COPY packages/rate-comparer/package.json ./packages/rate-comparer/package.json
COPY packages/mfe-warehouse/package.json ./packages/mfe-warehouse/package.json

# Install dependencies with a single attempt plus a shell-level retry
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts || \
    pnpm install --frozen-lockfile --ignore-scripts

# ============================================================================
# STAGE 2: BUILDER — Monorepo build with Turbo caching
# ============================================================================
FROM dependencies AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV HUSKY=0
ENV CI=true

WORKDIR /app

# All dependencies are already installed; copy the workspace sources the frontend build needs
COPY packages/shared ./packages/shared
COPY packages/ui ./packages/ui
COPY packages/frontend ./packages/frontend
COPY packages/client-sdk ./packages/client-sdk
COPY packages/rate-comparer ./packages/rate-comparer
COPY packages/mfe-warehouse ./packages/mfe-warehouse

# Build frontend assets with Turbo caching
RUN --mount=type=cache,id=turbo-cache,target=/app/.turbo \
    pnpm run build --filter @atlas/frontend

# ============================================================================
# STAGE 3: PRODUCTION — Nginx reverse proxy for SPA + API gateway
# ============================================================================
FROM nginx:alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae AS production

LABEL maintainer="xpallares1987-ai"
LABEL version="1.0.0"
LABEL description="Atlas Logistics Frontend - Production Nginx SPA"

# Non-root user already exists in nginx:alpine (uid 101)
RUN apk upgrade --no-cache && \
    apk add --no-cache ca-certificates curl && \
    rm -rf /var/cache/apk/*

# Copy Nginx configuration (API reverse proxy, SPA routing, security headers)
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf

# Copy built frontend SPA from builder
COPY --from=builder --chown=nginx:nginx /app/packages/frontend/dist /usr/share/nginx/html

# Create required nginx directories with proper permissions
RUN mkdir -p /var/cache/nginx /var/run /tmp/nginx && \
    touch /tmp/nginx.pid && \
    chown -R nginx:nginx /var/cache/nginx /var/run /tmp/nginx /tmp/nginx.pid /etc/nginx/conf.d /usr/share/nginx/html && \
    sed -i 's|pid\s\+/run/nginx.pid;|pid /tmp/nginx.pid;|g' /etc/nginx/nginx.conf && \
    sed -i 's|/var/run/nginx.pid|/tmp/nginx.pid|g' /etc/nginx/nginx.conf && \
    sed -i 's|^user .*|# user directive commented for non-root execution|g' /etc/nginx/nginx.conf

# Security context
USER nginx
WORKDIR /usr/share/nginx/html

EXPOSE 8080

# Healthcheck: Validate Nginx is responsive
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=15s \
    CMD curl -f http://localhost:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
