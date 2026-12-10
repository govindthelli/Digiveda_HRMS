-- Scheduled report delivery ledger (Phase 2 email reliability).
--
-- Additive only. Creates three tables, five enums, check constraints, status-transition
-- triggers and RLS policies. Does not alter scheduled_reports, saved_reports or any
-- existing column, and inserts no rows.
--
-- Run claim: the unique ("scheduleId", "periodKey") insert. A second worker that hits the
-- unique violation skips the run.
-- Tenant integrity: deliveries and attempts reference their parent by (id, companyId), so a
-- child row can never point at another company's parent.
-- UNCERTAIN is never retried automatically; only the manual resend path moves it back to
-- PENDING. SENT and CANCELLED are terminal.

DO $$ BEGIN
  CREATE TYPE "ScheduledReportRunStatus" AS ENUM ('PREPARING', 'DELIVERING', 'COMPLETED', 'COMPLETED_WITH_FAILURES', 'FAILED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ScheduledReportDeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'RETRYABLE', 'FAILED', 'UNCERTAIN', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ScheduledReportDeliveryMode" AS ENUM ('ATTACHMENT', 'DOWNLOAD_LINK');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ScheduledReportAttemptOutcome" AS ENUM ('IN_FLIGHT', 'SENT', 'RETRYABLE', 'THROTTLED', 'PROVIDER_UNAVAILABLE', 'FAILED', 'UNCERTAIN', 'NOT_ATTEMPTED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ScheduledReportAttemptTrigger" AS ENUM ('AUTOMATIC', 'MANUAL_RESEND');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "scheduled_report_runs" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "scheduleId" TEXT,
  "reportId" TEXT,
  "periodKey" TEXT NOT NULL,
  "status" "ScheduledReportRunStatus" NOT NULL DEFAULT 'PREPARING',
  "exportFormat" "ReportExportFormat" NOT NULL,
  "deliveryMode" "ScheduledReportDeliveryMode",
  "exportPath" TEXT,
  "exportFileName" TEXT,
  "exportMimeType" TEXT,
  "exportSizeBytes" INTEGER,
  "exportChecksum" TEXT,
  "exportExpiresAt" TIMESTAMP(3),
  "exportDeletedAt" TIMESTAMP(3),
  "generatedAt" TIMESTAMP(3),
  "totalRecords" INTEGER,
  "recipientCount" INTEGER NOT NULL DEFAULT 0,
  "sentCount" INTEGER NOT NULL DEFAULT 0,
  "failedCount" INTEGER NOT NULL DEFAULT 0,
  "uncertainCount" INTEGER NOT NULL DEFAULT 0,
  "cancelledCount" INTEGER NOT NULL DEFAULT 0,
  "prepareAttempts" INTEGER NOT NULL DEFAULT 0,
  "prepareLeaseToken" TEXT,
  "prepareLeaseExpiresAt" TIMESTAMP(3),
  "pausedUntil" TIMESTAMP(3),
  "pauseReason" TEXT,
  "consecutivePauses" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "lastError" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "scheduled_report_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scheduled_report_runs_period_key_check" CHECK (char_length("periodKey") BETWEEN 6 AND 40),
  CONSTRAINT "scheduled_report_runs_counts_check" CHECK (
    "recipientCount" >= 0 AND "sentCount" >= 0 AND "failedCount" >= 0 AND
    "uncertainCount" >= 0 AND "cancelledCount" >= 0 AND "prepareAttempts" >= 0 AND
    "consecutivePauses" >= 0 AND ("exportSizeBytes" IS NULL OR "exportSizeBytes" >= 0)
  ),
  CONSTRAINT "scheduled_report_runs_export_check" CHECK (
    "exportPath" IS NULL OR ("exportChecksum" IS NOT NULL AND "exportExpiresAt" IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS "scheduled_report_deliveries" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "recipientEmail" TEXT NOT NULL,
  "status" "ScheduledReportDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "countedAttempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 6,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "leaseToken" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "lockedBy" TEXT,
  "lastAttemptAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "providerMessageId" TEXT,
  "lastErrorClass" TEXT,
  "lastErrorCode" TEXT,
  "lastSmtpResponseCode" INTEGER,
  "lastError" TEXT,
  "cancelReason" TEXT,
  "manualResendPending" BOOLEAN NOT NULL DEFAULT false,
  "manualResendCount" INTEGER NOT NULL DEFAULT 0,
  "lastManualResendAt" TIMESTAMP(3),
  "lastManualResendById" TEXT,
  "lastManualResendReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "scheduled_report_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scheduled_report_deliveries_recipient_check" CHECK (
    "recipientEmail" = lower(btrim("recipientEmail")) AND position('@' IN "recipientEmail") > 1
  ),
  CONSTRAINT "scheduled_report_deliveries_attempts_check" CHECK (
    "attemptCount" >= 0 AND "countedAttempts" >= 0 AND "manualResendCount" >= 0 AND
    "maxAttempts" BETWEEN 1 AND 20
  ),
  CONSTRAINT "scheduled_report_deliveries_sending_lease_check" CHECK (
    "status" <> 'SENDING' OR ("leaseToken" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL)
  ),
  CONSTRAINT "scheduled_report_deliveries_sent_check" CHECK (
    "status" <> 'SENT' OR "sentAt" IS NOT NULL
  )
);

CREATE TABLE IF NOT EXISTS "scheduled_report_delivery_attempts" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "deliveryId" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "leaseToken" TEXT NOT NULL,
  "trigger" "ScheduledReportAttemptTrigger" NOT NULL DEFAULT 'AUTOMATIC',
  "claimedFromStatus" "ScheduledReportDeliveryStatus" NOT NULL,
  "outcome" "ScheduledReportAttemptOutcome" NOT NULL DEFAULT 'IN_FLIGHT',
  "workerId" TEXT,
  "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "smtpStartedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "providerMessageId" TEXT,
  "messageIdHeader" TEXT,
  "providerResponse" TEXT,
  "errorClass" TEXT,
  "errorCode" TEXT,
  "smtpResponseCode" INTEGER,
  "errorMessage" TEXT,
  "retryAfterMs" INTEGER,
  "requestedById" TEXT,
  "requestReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "scheduled_report_delivery_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scheduled_report_delivery_attempts_number_check" CHECK ("attemptNumber" >= 1),
  CONSTRAINT "scheduled_report_delivery_attempts_manual_check" CHECK (
    "trigger" <> 'MANUAL_RESEND' OR ("requestedById" IS NOT NULL AND "requestReason" IS NOT NULL)
  )
);

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "scheduled_report_runs_scheduleId_periodKey_key"
  ON "scheduled_report_runs"("scheduleId", "periodKey");
CREATE UNIQUE INDEX IF NOT EXISTS "scheduled_report_runs_id_companyId_key"
  ON "scheduled_report_runs"("id", "companyId");
CREATE INDEX IF NOT EXISTS "scheduled_report_runs_companyId_idx"
  ON "scheduled_report_runs"("companyId");
CREATE INDEX IF NOT EXISTS "scheduled_report_runs_companyId_status_idx"
  ON "scheduled_report_runs"("companyId", "status");
CREATE INDEX IF NOT EXISTS "scheduled_report_runs_status_prepareLeaseExpiresAt_idx"
  ON "scheduled_report_runs"("status", "prepareLeaseExpiresAt");
CREATE INDEX IF NOT EXISTS "scheduled_report_runs_exportExpiresAt_idx"
  ON "scheduled_report_runs"("exportExpiresAt");
CREATE INDEX IF NOT EXISTS "scheduled_report_runs_createdAt_idx"
  ON "scheduled_report_runs"("createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "scheduled_report_deliveries_runId_recipientEmail_key"
  ON "scheduled_report_deliveries"("runId", "recipientEmail");
CREATE UNIQUE INDEX IF NOT EXISTS "scheduled_report_deliveries_id_companyId_key"
  ON "scheduled_report_deliveries"("id", "companyId");
CREATE INDEX IF NOT EXISTS "scheduled_report_deliveries_companyId_idx"
  ON "scheduled_report_deliveries"("companyId");
CREATE INDEX IF NOT EXISTS "scheduled_report_deliveries_companyId_status_idx"
  ON "scheduled_report_deliveries"("companyId", "status");
CREATE INDEX IF NOT EXISTS "scheduled_report_deliveries_status_nextAttemptAt_idx"
  ON "scheduled_report_deliveries"("status", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "scheduled_report_deliveries_status_leaseExpiresAt_idx"
  ON "scheduled_report_deliveries"("status", "leaseExpiresAt");
CREATE INDEX IF NOT EXISTS "scheduled_report_deliveries_runId_status_idx"
  ON "scheduled_report_deliveries"("runId", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "scheduled_report_delivery_attempts_leaseToken_key"
  ON "scheduled_report_delivery_attempts"("leaseToken");
CREATE UNIQUE INDEX IF NOT EXISTS "scheduled_report_delivery_attempts_deliveryId_attemptNumber_key"
  ON "scheduled_report_delivery_attempts"("deliveryId", "attemptNumber");
CREATE INDEX IF NOT EXISTS "scheduled_report_delivery_attempts_companyId_idx"
  ON "scheduled_report_delivery_attempts"("companyId");
CREATE INDEX IF NOT EXISTS "scheduled_report_delivery_attempts_deliveryId_idx"
  ON "scheduled_report_delivery_attempts"("deliveryId");

-- Foreign keys
DO $$ BEGIN
  ALTER TABLE "scheduled_report_runs" ADD CONSTRAINT "scheduled_report_runs_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "scheduled_report_runs" ADD CONSTRAINT "scheduled_report_runs_scheduleId_fkey"
    FOREIGN KEY ("scheduleId") REFERENCES "scheduled_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "scheduled_report_runs" ADD CONSTRAINT "scheduled_report_runs_reportId_fkey"
    FOREIGN KEY ("reportId") REFERENCES "saved_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "scheduled_report_deliveries" ADD CONSTRAINT "scheduled_report_deliveries_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "scheduled_report_deliveries" ADD CONSTRAINT "scheduled_report_deliveries_runId_companyId_fkey"
    FOREIGN KEY ("runId", "companyId") REFERENCES "scheduled_report_runs"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "scheduled_report_delivery_attempts" ADD CONSTRAINT "scheduled_report_delivery_attempts_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "scheduled_report_delivery_attempts" ADD CONSTRAINT "scheduled_report_delivery_attempts_deliveryId_companyId_fkey"
    FOREIGN KEY ("deliveryId", "companyId") REFERENCES "scheduled_report_deliveries"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Status-transition guards. The application validates the same table
-- (scheduled-delivery-state.ts); these triggers stop any other code path or stale worker.
CREATE OR REPLACE FUNCTION scheduled_report_run_status_guard() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = OLD."status" THEN
    RETURN NEW;
  END IF;
  IF (OLD."status"::text, NEW."status"::text) IN (
    ('PREPARING', 'DELIVERING'), ('PREPARING', 'COMPLETED'), ('PREPARING', 'FAILED'), ('PREPARING', 'CANCELLED'),
    ('DELIVERING', 'COMPLETED'), ('DELIVERING', 'COMPLETED_WITH_FAILURES'), ('DELIVERING', 'FAILED'), ('DELIVERING', 'CANCELLED'),
    ('COMPLETED_WITH_FAILURES', 'DELIVERING'), ('FAILED', 'DELIVERING')
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid scheduled report run transition % -> %', OLD."status", NEW."status"
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS scheduled_report_runs_status_guard ON "scheduled_report_runs";
CREATE TRIGGER scheduled_report_runs_status_guard
  BEFORE UPDATE OF "status" ON "scheduled_report_runs"
  FOR EACH ROW EXECUTE FUNCTION scheduled_report_run_status_guard();

CREATE OR REPLACE FUNCTION scheduled_report_delivery_status_guard() RETURNS trigger AS $$
BEGIN
  IF NEW."companyId" <> OLD."companyId" OR NEW."runId" <> OLD."runId" OR NEW."recipientEmail" <> OLD."recipientEmail" THEN
    RAISE EXCEPTION 'Scheduled report delivery identity is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = OLD."status" THEN
    RETURN NEW;
  END IF;
  IF (OLD."status"::text, NEW."status"::text) IN (
    ('PENDING', 'SENDING'), ('PENDING', 'FAILED'), ('PENDING', 'CANCELLED'),
    ('RETRYABLE', 'SENDING'), ('RETRYABLE', 'FAILED'), ('RETRYABLE', 'CANCELLED'),
    ('SENDING', 'SENT'), ('SENDING', 'RETRYABLE'), ('SENDING', 'FAILED'), ('SENDING', 'UNCERTAIN'),
    ('SENDING', 'CANCELLED'), ('SENDING', 'PENDING'),
    ('FAILED', 'PENDING'), ('UNCERTAIN', 'PENDING'), ('UNCERTAIN', 'SENT'), ('UNCERTAIN', 'FAILED')
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid scheduled report delivery transition % -> %', OLD."status", NEW."status"
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS scheduled_report_deliveries_status_guard ON "scheduled_report_deliveries";
CREATE TRIGGER scheduled_report_deliveries_status_guard
  BEFORE UPDATE ON "scheduled_report_deliveries"
  FOR EACH ROW EXECUTE FUNCTION scheduled_report_delivery_status_guard();

-- An attempt is written once as IN_FLIGHT and closed once. A closed attempt never changes.
CREATE OR REPLACE FUNCTION scheduled_report_attempt_outcome_guard() RETURNS trigger AS $$
BEGIN
  IF OLD."outcome" <> 'IN_FLIGHT' THEN
    RAISE EXCEPTION 'Scheduled report delivery attempt % is already closed', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."deliveryId" <> OLD."deliveryId" OR NEW."companyId" <> OLD."companyId"
     OR NEW."attemptNumber" <> OLD."attemptNumber" OR NEW."leaseToken" <> OLD."leaseToken" THEN
    RAISE EXCEPTION 'Scheduled report delivery attempt identity is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS scheduled_report_delivery_attempts_outcome_guard ON "scheduled_report_delivery_attempts";
CREATE TRIGGER scheduled_report_delivery_attempts_outcome_guard
  BEFORE UPDATE ON "scheduled_report_delivery_attempts"
  FOR EACH ROW EXECUTE FUNCTION scheduled_report_attempt_outcome_guard();

-- Row level security, same policy shape as the other tenant tables.
ALTER TABLE "scheduled_report_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_report_runs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scheduled_report_runs_tenant_isolation ON "scheduled_report_runs";
CREATE POLICY scheduled_report_runs_tenant_isolation ON "scheduled_report_runs"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "scheduled_report_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_report_deliveries" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scheduled_report_deliveries_tenant_isolation ON "scheduled_report_deliveries";
CREATE POLICY scheduled_report_deliveries_tenant_isolation ON "scheduled_report_deliveries"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "scheduled_report_delivery_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_report_delivery_attempts" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scheduled_report_delivery_attempts_tenant_isolation ON "scheduled_report_delivery_attempts";
CREATE POLICY scheduled_report_delivery_attempts_tenant_isolation ON "scheduled_report_delivery_attempts"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));
