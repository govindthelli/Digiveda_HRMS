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

# Copy remaining source code and build NestJS app + seed script
COPY . .
ENV NODE_ENV=production
RUN pnpm build \
    && npx tsc prisma/seed.ts --outDir dist/prisma --module commonjs --target es2022 --esModuleInterop --skipLibCheck

# Verify compiled app & seed entrypoints exist
RUN test -f /app/dist/main.js && test -f /app/dist/prisma/seed.js


# =========================================
# 2. PRODUCTION STAGE
# =========================================
FROM node:20-alpine AS production

WORKDIR /app

# OpenSSL is required by Prisma query engine on Alpine
RUN apk add --no-cache openssl

RUN corepack enable && corepack prepare pnpm@8.14.0 --activate

# Install production dependencies only
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --no-frozen-lockfile && pnpm store prune

# Copy Prisma schema, migrations & generated client engines
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

# Copy built application & compiled seed script
COPY --from=builder /app/dist ./dist

# Create directories for uploads and audit logs
RUN mkdir -p /app/uploads /app/logs/audit-retention /app/logs/audit-failover

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "dist/main.js"]
