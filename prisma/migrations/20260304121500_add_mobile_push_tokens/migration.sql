-- ============================================================
-- ADD MOBILE PUSH TOKENS
-- Persists mobile device push registrations for user accounts
-- ============================================================

-- CreateTable
CREATE TABLE "mobile_push_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'EXPO',
    "platform" TEXT,
    "deviceBindingId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mobile_push_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mobile_push_tokens_token_key" ON "mobile_push_tokens"("token");

-- CreateIndex
CREATE INDEX "mobile_push_tokens_userId_idx" ON "mobile_push_tokens"("userId");

-- CreateIndex
CREATE INDEX "mobile_push_tokens_isActive_idx" ON "mobile_push_tokens"("isActive");

-- CreateIndex
CREATE INDEX "mobile_push_tokens_provider_idx" ON "mobile_push_tokens"("provider");

-- CreateIndex
CREATE INDEX "mobile_push_tokens_platform_idx" ON "mobile_push_tokens"("platform");

-- AddForeignKey
ALTER TABLE "mobile_push_tokens" ADD CONSTRAINT "mobile_push_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
