# =========================================
# 1. BUILD STAGE
# =========================================
FROM node:20-alpine AS builder

WORKDIR /app

# Enable corepack for pnpm@8.14.0
RUN corepack enable && corepack prepare pnpm@8.14.0 --activate

# Install all dependencies (including devDependencies for NestJS build, Prisma CLI & tsc)
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --no-frozen-lockfile

# Copy Prisma schema & generate client
COPY prisma ./prisma
RUN pnpm db:generate

# Copy remaining source code and build NestJS app + seed scripts
COPY . .
ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=2560"
RUN pnpm build \
    && pnpm exec tsc prisma/seed.ts prisma/seed-org-hierarchy.ts \
       --outDir dist/prisma \
       --module commonjs \
       --target es2022 \
       --moduleResolution node \
       --esModuleInterop \
       --skipLibCheck

# Verify compiled app & seed entrypoints exist
RUN test -f /app/dist/main.js \
    && test -f /app/dist/prisma/seed.js \
    && test -f /app/dist/prisma/seed-org-hierarchy.js


# =========================================
# 2. PRODUCTION STAGE
# =========================================
FROM node:20-alpine AS production

WORKDIR /app

# OpenSSL is required by Prisma query engine; clamav provides clamscan for upload scanning
RUN apk add --no-cache openssl clamav \
    && freshclam || true

RUN corepack enable && corepack prepare pnpm@8.14.0 --activate

# Install production dependencies only
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --no-frozen-lockfile && pnpm store prune

# Copy Prisma schema, migrations & generate client for production layout
COPY --from=builder /app/prisma ./prisma
RUN pnpm exec prisma generate

# Copy built application & compiled seed scripts
COPY --from=builder /app/dist ./dist

# Create directories for uploads and audit logs and set ownership
RUN addgroup -S appgroup && adduser -S appuser -G appgroup \
    && mkdir -p /app/uploads /app/logs/audit-retention /app/logs/audit-failover \
    && chown -R appuser:appgroup /app

USER appuser

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "dist/main.js"]
