CREATE TYPE "WebhookDispatchStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "webhook_dispatch_jobs" (
  "id" TEXT NOT NULL,
  "endpointId" TEXT NOT NULL,
  "eventType" "WebhookEventType" NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "WebhookDispatchStatus" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAttemptAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "webhook_dispatch_jobs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "api_oauth_access_tokens" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "apiKeyId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "environment" "ApiEnvironment" NOT NULL DEFAULT 'PRODUCTION',
  "scopes" TEXT[] NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "api_oauth_access_tokens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sso_pending_states" (
  "state" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sso_pending_states_pkey" PRIMARY KEY ("state")
);

CREATE INDEX "webhook_dispatch_jobs_endpointId_idx" ON "webhook_dispatch_jobs"("endpointId");
CREATE INDEX "webhook_dispatch_jobs_status_nextAttemptAt_idx" ON "webhook_dispatch_jobs"("status", "nextAttemptAt");
CREATE INDEX "webhook_dispatch_jobs_createdAt_idx" ON "webhook_dispatch_jobs"("createdAt");

CREATE UNIQUE INDEX "api_oauth_access_tokens_tokenHash_key" ON "api_oauth_access_tokens"("tokenHash");
CREATE INDEX "api_oauth_access_tokens_apiKeyId_idx" ON "api_oauth_access_tokens"("apiKeyId");
CREATE INDEX "api_oauth_access_tokens_expiresAt_idx" ON "api_oauth_access_tokens"("expiresAt");
CREATE INDEX "api_oauth_access_tokens_companyId_environment_idx" ON "api_oauth_access_tokens"("companyId", "environment");

CREATE INDEX "sso_pending_states_expiresAt_idx" ON "sso_pending_states"("expiresAt");

ALTER TABLE "webhook_dispatch_jobs"
ADD CONSTRAINT "webhook_dispatch_jobs_endpointId_fkey"
FOREIGN KEY ("endpointId") REFERENCES "webhook_endpoints"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;

ALTER TABLE "api_oauth_access_tokens"
ADD CONSTRAINT "api_oauth_access_tokens_apiKeyId_fkey"
FOREIGN KEY ("apiKeyId") REFERENCES "api_keys"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;
