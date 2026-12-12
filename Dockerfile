# syntax=docker/dockerfile:1

# ---- Stage 1: Builder ----
FROM node:20-alpine AS builder

WORKDIR /app

# Enable pnpm via corepack
RUN corepack enable && corepack prepare pnpm@latest --activate

# Install OpenSSL for Prisma on Alpine
RUN apk add --no-cache openssl libc6-compat

# Copy dependency manifests first for layer caching
COPY package.json pnpm-lock.yaml* ./
COPY prisma ./prisma/

# Install all dependencies (including devDependencies for Nest/TS build & Prisma CLI)
RUN pnpm install --frozen-lockfile || pnpm install

# Generate Prisma Client (5.22.0)
RUN pnpm exec prisma generate

# Copy application source
COPY . .

# Cap Node heap to prevent SIGKILL (OOM) during TypeScript compilation on smaller EC2 instances
ENV NODE_OPTIONS="--max-old-space-size=2048"

# Build NestJS application
RUN pnpm build

# Compile Prisma seed scripts (seed.ts, seed-org-hierarchy.ts) into dist/prisma/
RUN pnpm exec tsc prisma/*.ts --outDir dist/prisma --module commonjs --target ES2021 --esModuleInterop --skipLibCheck || true

# Prune devDependencies for a smaller runtime node_modules (keeps prisma CLI & @prisma/client)
RUN pnpm prune --prod

# ---- Stage 2: Production Runtime ----
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Runtime dependencies required by Prisma engines on Alpine
RUN apk add --no-cache openssl libc6-compat dumb-init

# Copy built artifacts, Prisma schema/migrations, and pruned node_modules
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
