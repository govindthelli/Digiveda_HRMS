# syntax=docker/dockerfile:1

# ---- Stage 1: Builder ----
FROM node:20-alpine AS builder

WORKDIR /app

# Cap Node heap early so both prisma generate and NestJS/TS builds have 2048MB available
ENV NODE_OPTIONS="--max-old-space-size=2048"

# Enable pnpm via corepack
RUN corepack enable && corepack prepare pnpm@latest --activate

# Install OpenSSL for Prisma on Alpine
RUN apk add --no-cache openssl libc6-compat

# Copy dependency manifests first for layer caching
COPY package.json pnpm-lock.yaml* ./
COPY prisma ./prisma/

# Install dependencies (with modest concurrency to stay friendly on low-RAM instances)
RUN pnpm install --frozen-lockfile --child-concurrency=2 --network-concurrency=4 \
    || pnpm install --no-frozen-lockfile --child-concurrency=2 --network-concurrency=4

# Generate Prisma Client (5.22.0) with 2048MB heap active
RUN ./node_modules/.bin/prisma generate

# Copy application source
COPY . .

# Build NestJS application
RUN pnpm build

# Compile Prisma seed scripts (seed.ts, seed-org-hierarchy.ts) into dist/prisma/
RUN pnpm exec tsc prisma/*.ts --outDir dist/prisma --module commonjs --target ES2021 --esModuleInterop --skipLibCheck || true

# Prune devDependencies while keeping prisma CLI available if needed
RUN pnpm prune --prod && pnpm add --no-save prisma@5.22.0

# ---- Stage 2: Production Runtime ----
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Runtime dependencies required by Prisma engines on Alpine
RUN apk add --no-cache openssl libc6-compat dumb-init

# Copy built artifacts, Prisma schema/migrations, and runtime node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma

# Ensure non-root node user owns /app
RUN chown -R node:node /app
USER node

EXPOSE 3000

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
