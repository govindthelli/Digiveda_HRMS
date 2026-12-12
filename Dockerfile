# syntax=docker/dockerfile:1

# ---- Stage 1: Builder ----
FROM node:20-alpine AS builder

WORKDIR /app

# Give Node 3072MB heap so prisma generate and NestJS/TS compilation don't hit a 2048MB heap OOM
ENV NODE_OPTIONS="--max-old-space-size=3072" \
    npm_config_fetch_retries=3

# Install pnpm and OpenSSL/compatibility libs required by Prisma on Alpine
RUN apk add --no-cache openssl libc6-compat && \
    npm install -g pnpm@9 --no-fund --no-audit

# Copy dependency manifests and Prisma schema first for layer caching
COPY package.json pnpm-lock.yaml* ./
COPY prisma ./prisma/

# Install dependencies with modest concurrency for low-RAM hosts
RUN pnpm install --frozen-lockfile --child-concurrency=2 --network-concurrency=4 \
    || pnpm install --no-frozen-lockfile --child-concurrency=2 --network-concurrency=4

# Generate Prisma Client
RUN ./node_modules/.bin/prisma generate

# Copy application source and compile NestJS + Prisma seed scripts
COPY . .
RUN pnpm build
RUN ./node_modules/.bin/tsc prisma/*.ts --outDir dist/prisma --module commonjs --target ES2021 --esModuleInterop --skipLibCheck

# Prune devDependencies while keeping prisma CLI available for migrate deploy
RUN pnpm prune --prod && \
    ([ -x ./node_modules/.bin/prisma ] || pnpm add --no-save prisma@5.22.0)

# ---- Stage 2: Production Runtime ----
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Runtime dependencies required by Prisma engines and signal handling
RUN apk add --no-cache openssl libc6-compat dumb-init

# Copy built artifacts, Prisma files, and production node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma

# Run as non-root node user
RUN chown -R node:node /app
USER node

EXPOSE 3000

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
