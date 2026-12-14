# syntax=docker/dockerfile:1

# ---- Stage 1: Builder ----
FROM node:20-alpine AS builder

WORKDIR /app

ENV NODE_OPTIONS="--max-old-space-size=3072" \
    npm_config_fetch_retries=3

RUN apk add --no-cache openssl libc6-compat && \
    npm install -g pnpm@9 --no-fund --no-audit

COPY package.json pnpm-lock.yaml* ./
COPY prisma ./prisma/

RUN pnpm install --frozen-lockfile --child-concurrency=2 --network-concurrency=4 \
    || pnpm install --no-frozen-lockfile --child-concurrency=2 --network-concurrency=4

RUN ./node_modules/.bin/prisma generate

COPY . .
RUN pnpm build
RUN ./node_modules/.bin/tsc prisma/*.ts --outDir dist/prisma --module commonjs --target ES2021 --esModuleInterop --skipLibCheck

RUN pnpm prune --prod && \
    ([ -x ./node_modules/.bin/prisma ] || pnpm add prisma@5.22.0)

# ---- Stage 2: Production Runtime ----
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

RUN apk add --no-cache openssl libc6-compat dumb-init clamav

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/docker-entrypoint.sh ./docker-entrypoint.sh

RUN chmod +x /app/docker-entrypoint.sh && \
    mkdir -p /var/lib/clamav && \
    chown -R node:node /app /var/lib/clamav

USER node

EXPOSE 3000

ENTRYPOINT ["dumb-init", "--", "/app/docker-entrypoint.sh"]
CMD ["node", "dist/main.js"]
