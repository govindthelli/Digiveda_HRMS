# ============================================================================
# Multi-stage Dockerfile for the standalone NestJS API (backend/) — Production
# ============================================================================
# Build context = ./backend
#   docker build -f backend/Dockerfile -t hrms-api:latest ./backend
# Run: docker run -p 3000:3000 --env-file .env.production hrms-api:latest
# ============================================================================

ARG DUMB_INIT_VERSION=1.2.5-2
ARG CA_CERTIFICATES_VERSION=20230311+deb12u1
ARG CURL_VERSION=7.88.1-10+deb12u14
ARG PYTHON3_VERSION=3.11.2-1+b1
ARG PYTHON3_PIP_VERSION=23.0.1+dfsg-1
ARG PYTHON3_VENV_VERSION=3.11.2-1+b1
ARG CLAMAV_VERSION=1.4.3+dfsg-1~deb12u2
ARG CLAMAV_FRESHCLAM_VERSION=1.4.3+dfsg-1~deb12u2
ARG LIBGOMP1_VERSION=12.2.0-14+deb12u1
ARG LIBGLIB2_0_0_VERSION=2.74.6-2+deb12u8
ARG LIBGL1_VERSION=1.6.0-1
ARG LIBSM6_VERSION=2:1.2.3-1
ARG LIBXEXT6_VERSION=2:1.3.4-1+b1
ARG LIBXRENDER1_VERSION=1:0.9.10-1.1

# ----------------------------------------------------------------------------
# Stage 1: Base — pnpm + dumb-init
# ----------------------------------------------------------------------------
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS base
ARG DUMB_INIT_VERSION
ARG CA_CERTIFICATES_VERSION

# pnpm is provisioned by corepack, which resolves the exact version from the
# `packageManager` field in package.json.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
    dumb-init=${DUMB_INIT_VERSION} \
    ca-certificates=${CA_CERTIFICATES_VERSION} \
    && rm -rf /var/lib/apt/lists/*

# Standalone manifest + lockfile.
COPY package.json pnpm-lock.yaml ./

# ----------------------------------------------------------------------------
# Stage 2: Dependencies (prod + dev, needed for the build)
# ----------------------------------------------------------------------------
FROM base AS deps
RUN pnpm install --frozen-lockfile --prod=false

# ----------------------------------------------------------------------------
# Stage 3: Builder — generate Prisma client, compile, then prune to prod-only.
# `pnpm prune --prod` keeps @prisma/client + the generated .prisma/client and
# drops dev dependencies, yielding a runtime node_modules with the client baked in.
# ----------------------------------------------------------------------------
FROM base AS builder
ENV HUSKY=0
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm db:generate \
    && pnpm build \
    && pnpm prune --prod

# ----------------------------------------------------------------------------
# Stage 4: Production runtime
# ----------------------------------------------------------------------------
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS production
ARG DUMB_INIT_VERSION
ARG CURL_VERSION
ARG PYTHON3_VERSION
ARG PYTHON3_PIP_VERSION
ARG PYTHON3_VENV_VERSION
ARG CLAMAV_VERSION
ARG CLAMAV_FRESHCLAM_VERSION
ARG LIBGOMP1_VERSION
ARG LIBGLIB2_0_0_VERSION
ARG LIBGL1_VERSION
ARG LIBSM6_VERSION
ARG LIBXEXT6_VERSION
ARG LIBXRENDER1_VERSION

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
    dumb-init=${DUMB_INIT_VERSION} \
    curl=${CURL_VERSION} \
    python3=${PYTHON3_VERSION} \
    python3-pip=${PYTHON3_PIP_VERSION} \
    python3-venv=${PYTHON3_VENV_VERSION} \
    clamav=${CLAMAV_VERSION} \
    clamav-freshclam=${CLAMAV_FRESHCLAM_VERSION} \
    libgomp1=${LIBGOMP1_VERSION} \
    libglib2.0-0=${LIBGLIB2_0_0_VERSION} \
    libgl1=${LIBGL1_VERSION} \
    libsm6=${LIBSM6_VERSION} \
    libxext6=${LIBXEXT6_VERSION} \
    libxrender1=${LIBXRENDER1_VERSION} \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs --create-home nestjs

WORKDIR /app

COPY --chown=nestjs:nodejs package.json ./package.json
COPY requirements-ocr.txt /tmp/requirements-ocr.txt
COPY --chown=nestjs:nodejs docker-entrypoint.sh ./docker-entrypoint.sh

# Dedicated OCR runtime used by receipt scanning.
RUN python3 -m venv /opt/ocr-venv \
    && /opt/ocr-venv/bin/python -m pip install --upgrade pip \
    && /opt/ocr-venv/bin/python -m pip install --require-hashes --no-deps -r /tmp/requirements-ocr.txt \
    && rm /tmp/requirements-ocr.txt

# Built app + prod-only node_modules (with the generated Prisma client) + prisma + scripts.
# dist includes src/modules/job-postings/fonts (Noto Sans, Noto Sans Devanagari, OFL).
# scripts/build.cjs copies those files after nest build. The PDF resolves them
# next to the compiled module, so this image does not need a second font copy.
COPY --chown=nestjs:nodejs --from=builder /app/dist ./dist
COPY --chown=nestjs:nodejs --from=builder /app/node_modules ./node_modules
COPY --chown=nestjs:nodejs --from=builder /app/scripts ./scripts
COPY --chown=nestjs:nodejs --from=builder /app/prisma ./prisma

RUN mkdir -p /app/uploads /app/logs /home/nestjs/.paddlex /var/lib/clamav /var/run/clamav \
    && chmod 755 /app/docker-entrypoint.sh \
    && chown -R nestjs:nodejs /app/uploads /app/logs /home/nestjs /opt/ocr-venv /var/lib/clamav /var/run/clamav /app/docker-entrypoint.sh \
    && chmod -R 750 /opt/ocr-venv

USER nestjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:3000/api/v1/health || exit 1

ENV NODE_ENV=production
ENV PADDLEOCR_PYTHON_BIN=/opt/ocr-venv/bin/python
ENV PADDLEOCR_ENABLE_MKLDNN=false
ENV PADDLE_PDX_MODEL_SOURCE=HuggingFace

ENTRYPOINT ["dumb-init", "--", "/app/docker-entrypoint.sh"]
CMD ["node", "dist/main.js"]

ARG BUILD_DATE
ARG VCS_REF
ARG VERSION
LABEL org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.title="HRMS API" \
      org.opencontainers.image.description="HRMS Ultimate Enterprise - NestJS Backend API" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.vendor="HRMS Enterprise" \
      org.opencontainers.image.licenses="PROPRIETARY" \
      maintainer="devops@hrms.com"
