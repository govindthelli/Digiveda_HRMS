-- Job portal distribution rows, events, and the LinkedIn feed token.
-- Additive only. Does not alter job_postings or boardSyncStatus.
--
-- JobPortalPostingStatus: FAILED is terminal for the worker. Retryable errors
-- stay PENDING and set a later nextAttemptAt. Allowed transitions include
-- CLOSED -> PENDING (republish) and FAILED -> PENDING (manual retry).

DO $$ BEGIN
  CREATE TYPE "JobPortalBoardCode" AS ENUM ('NAUKRI', 'HIRIST', 'IIMJOBS', 'NONE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "JobPortalPostingStatus" AS ENUM ('PENDING', 'SUBMITTED', 'LIVE', 'FAILED', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "JobPortalOperation" AS ENUM ('PUBLISH', 'UPDATE', 'CLOSE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "job_portal_postings" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "jobPostingId" TEXT NOT NULL,
  "integrationConfigId" TEXT NOT NULL,
  "portalCode" TEXT NOT NULL,
  "boardCode" "JobPortalBoardCode" NOT NULL DEFAULT 'NONE',
  "status" "JobPortalPostingStatus" NOT NULL DEFAULT 'PENDING',
  "operation" "JobPortalOperation" NOT NULL,
  "remotePostingId" TEXT,
  "remotePostingUrl" TEXT,
  "portalOptions" JSONB,
  "contentHash" TEXT NOT NULL,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 3,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAttemptAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3),
  "liveAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "lockedAt" TIMESTAMP(3),
  "lockedBy" TEXT,
  "lastError" TEXT,
  "lastProviderCode" TEXT,
  "lastProviderPayload" JSONB,
  "idempotencyKey" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "job_portal_postings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "job_portal_posting_events" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "jobPortalPostingId" TEXT NOT NULL,
  "operation" "JobPortalOperation" NOT NULL,
  "fromStatus" "JobPortalPostingStatus",
  "toStatus" "JobPortalPostingStatus" NOT NULL,
  "message" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "job_portal_posting_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "job_portal_feed_tokens" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "tokenPrefix" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "rotatedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "job_portal_feed_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "job_portal_postings_posting_integration_board_key"
  ON "job_portal_postings"("jobPostingId", "integrationConfigId", "boardCode");
CREATE UNIQUE INDEX IF NOT EXISTS "job_portal_postings_company_idempotency_key"
  ON "job_portal_postings"("companyId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "job_portal_postings_companyId_idx"
  ON "job_portal_postings"("companyId");
CREATE INDEX IF NOT EXISTS "job_portal_postings_companyId_status_nextAttemptAt_idx"
  ON "job_portal_postings"("companyId", "status", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "job_portal_postings_integrationConfigId_status_idx"
  ON "job_portal_postings"("integrationConfigId", "status");
CREATE INDEX IF NOT EXISTS "job_portal_postings_jobPostingId_idx"
  ON "job_portal_postings"("jobPostingId");

CREATE INDEX IF NOT EXISTS "job_portal_posting_events_companyId_idx"
  ON "job_portal_posting_events"("companyId");
CREATE INDEX IF NOT EXISTS "job_portal_posting_events_jobPortalPostingId_idx"
  ON "job_portal_posting_events"("jobPortalPostingId");

CREATE UNIQUE INDEX IF NOT EXISTS "job_portal_feed_tokens_companyId_key"
  ON "job_portal_feed_tokens"("companyId");
CREATE UNIQUE INDEX IF NOT EXISTS "job_portal_feed_tokens_tokenHash_key"
  ON "job_portal_feed_tokens"("tokenHash");
CREATE INDEX IF NOT EXISTS "job_portal_feed_tokens_companyId_idx"
  ON "job_portal_feed_tokens"("companyId");

DO $$ BEGIN
  ALTER TABLE "job_portal_postings" ADD CONSTRAINT "job_portal_postings_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "job_portal_postings" ADD CONSTRAINT "job_portal_postings_jobPostingId_fkey"
    FOREIGN KEY ("jobPostingId") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "job_portal_postings" ADD CONSTRAINT "job_portal_postings_integrationConfigId_fkey"
    FOREIGN KEY ("integrationConfigId") REFERENCES "integration_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "job_portal_posting_events" ADD CONSTRAINT "job_portal_posting_events_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "job_portal_posting_events" ADD CONSTRAINT "job_portal_posting_events_jobPortalPostingId_fkey"
    FOREIGN KEY ("jobPortalPostingId") REFERENCES "job_portal_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "job_portal_feed_tokens" ADD CONSTRAINT "job_portal_feed_tokens_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "job_portal_postings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_portal_postings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS job_portal_postings_tenant_isolation ON "job_portal_postings";
CREATE POLICY job_portal_postings_tenant_isolation ON "job_portal_postings"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "job_portal_posting_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_portal_posting_events" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS job_portal_posting_events_tenant_isolation ON "job_portal_posting_events";
CREATE POLICY job_portal_posting_events_tenant_isolation ON "job_portal_posting_events"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "job_portal_feed_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_portal_feed_tokens" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS job_portal_feed_tokens_tenant_isolation ON "job_portal_feed_tokens";
CREATE POLICY job_portal_feed_tokens_tenant_isolation ON "job_portal_feed_tokens"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));
