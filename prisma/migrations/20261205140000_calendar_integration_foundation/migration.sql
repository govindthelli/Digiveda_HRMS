-- Additive calendar foundation. Does not drop or rename interview columns.
-- Tokens are not stored in this migration. Application code writes ciphertext only.
-- Seeded permission rows: recruitment.calendar.read, recruitment.calendar.manage.
-- Grants: read to SUPER_ADMIN, ADMIN, HR_ADMIN, HR_MANAGER.
-- Grants: manage to SUPER_ADMIN, ADMIN, HR_ADMIN.
-- Existing role and user rows are not rewritten.

CREATE TYPE "CalendarProvider" AS ENUM ('GOOGLE', 'MICROSOFT');
CREATE TYPE "CalendarOwnerType" AS ENUM ('COMPANY_MAILBOX', 'EMPLOYEE');
CREATE TYPE "CalendarConnectionStatus" AS ENUM ('ACTIVE', 'REVOKED', 'ERROR', 'PENDING');
CREATE TYPE "CalendarSyncStatus" AS ENUM ('PENDING', 'SYNCED', 'FAILED', 'CANCELLED');
CREATE TYPE "CalendarSyncOperation" AS ENUM ('CREATE', 'UPDATE', 'CANCEL');
CREATE TYPE "CalendarSyncJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'RETRY', 'COMPLETED', 'FAILED');

ALTER TABLE "interviews" ADD COLUMN "calendarSyncStatus" TEXT;
ALTER TABLE "interviews" ADD COLUMN "calendarHtmlLink" TEXT;
ALTER TABLE "interviews" ADD COLUMN "timeZone" TEXT;

CREATE TABLE "calendar_connections" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "provider" "CalendarProvider" NOT NULL,
    "ownerType" "CalendarOwnerType" NOT NULL DEFAULT 'COMPANY_MAILBOX',
    "employeeId" TEXT,
    "accountEmail" TEXT NOT NULL,
    "externalAccountId" TEXT,
    "calendarId" TEXT,
    "scopes" TEXT NOT NULL,
    "accessTokenCipher" TEXT,
    "refreshTokenCipher" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "status" "CalendarConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "connectedByUserId" TEXT,
    "lastError" TEXT,
    "lastRefreshedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "calendar_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "calendar_connections_companyId_provider_accountEmail_key"
  ON "calendar_connections"("companyId", "provider", "accountEmail");
CREATE INDEX "calendar_connections_companyId_idx" ON "calendar_connections"("companyId");
CREATE INDEX "calendar_connections_companyId_status_idx" ON "calendar_connections"("companyId", "status");
CREATE INDEX "calendar_connections_employeeId_idx" ON "calendar_connections"("employeeId");

ALTER TABLE "calendar_connections"
  ADD CONSTRAINT "calendar_connections_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "calendar_connections"
  ADD CONSTRAINT "calendar_connections_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "interview_calendar_syncs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "provider" "CalendarProvider" NOT NULL,
    "externalCalendarId" TEXT,
    "externalEventId" TEXT,
    "externalConferenceId" TEXT,
    "meetingUrl" TEXT,
    "htmlLink" TEXT,
    "etag" TEXT,
    "syncStatus" "CalendarSyncStatus" NOT NULL DEFAULT 'PENDING',
    "lastError" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "idempotencyKey" TEXT NOT NULL,
    "attendeeSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "interview_calendar_syncs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "interview_calendar_syncs_idempotencyKey_key" ON "interview_calendar_syncs"("idempotencyKey");
CREATE INDEX "interview_calendar_syncs_interviewId_idx" ON "interview_calendar_syncs"("interviewId");
CREATE INDEX "interview_calendar_syncs_companyId_syncStatus_idx" ON "interview_calendar_syncs"("companyId", "syncStatus");
CREATE INDEX "interview_calendar_syncs_connectionId_idx" ON "interview_calendar_syncs"("connectionId");

ALTER TABLE "interview_calendar_syncs"
  ADD CONSTRAINT "interview_calendar_syncs_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "interview_calendar_syncs"
  ADD CONSTRAINT "interview_calendar_syncs_interviewId_fkey"
  FOREIGN KEY ("interviewId") REFERENCES "interviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "interview_calendar_syncs"
  ADD CONSTRAINT "interview_calendar_syncs_connectionId_fkey"
  FOREIGN KEY ("connectionId") REFERENCES "calendar_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "calendar_sync_jobs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "connectionId" TEXT,
    "operation" "CalendarSyncOperation" NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" "CalendarSyncJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastError" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "calendar_sync_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "calendar_sync_jobs_idempotencyKey_key" ON "calendar_sync_jobs"("idempotencyKey");
CREATE INDEX "calendar_sync_jobs_companyId_status_nextAttemptAt_idx"
  ON "calendar_sync_jobs"("companyId", "status", "nextAttemptAt");
CREATE INDEX "calendar_sync_jobs_interviewId_idx" ON "calendar_sync_jobs"("interviewId");

ALTER TABLE "calendar_sync_jobs"
  ADD CONSTRAINT "calendar_sync_jobs_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "calendar_sync_jobs"
  ADD CONSTRAINT "calendar_sync_jobs_interviewId_fkey"
  FOREIGN KEY ("interviewId") REFERENCES "interviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "calendar_sync_jobs"
  ADD CONSTRAINT "calendar_sync_jobs_connectionId_fkey"
  FOREIGN KEY ("connectionId") REFERENCES "calendar_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "calendar_oauth_states" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "CalendarProvider" NOT NULL,
    "state" TEXT NOT NULL,
    "codeVerifierCipher" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "scopes" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "calendar_oauth_states_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "calendar_oauth_states_state_key" ON "calendar_oauth_states"("state");
CREATE INDEX "calendar_oauth_states_companyId_idx" ON "calendar_oauth_states"("companyId");
CREATE INDEX "calendar_oauth_states_expiresAt_idx" ON "calendar_oauth_states"("expiresAt");

ALTER TABLE "calendar_oauth_states"
  ADD CONSTRAINT "calendar_oauth_states_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "calendar_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "calendar_connections" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calendar_connections_tenant_isolation ON "calendar_connections";
CREATE POLICY calendar_connections_tenant_isolation ON "calendar_connections"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "interview_calendar_syncs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interview_calendar_syncs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS interview_calendar_syncs_tenant_isolation ON "interview_calendar_syncs";
CREATE POLICY interview_calendar_syncs_tenant_isolation ON "interview_calendar_syncs"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "calendar_sync_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "calendar_sync_jobs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calendar_sync_jobs_tenant_isolation ON "calendar_sync_jobs";
CREATE POLICY calendar_sync_jobs_tenant_isolation ON "calendar_sync_jobs"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "calendar_oauth_states" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "calendar_oauth_states" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calendar_oauth_states_tenant_isolation ON "calendar_oauth_states";
CREATE POLICY calendar_oauth_states_tenant_isolation ON "calendar_oauth_states"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  (md5('recruitment.calendar.read')::uuid, 'Read interview calendar connections', 'recruitment.calendar.read', 'recruitment', 'read', 'View company interview calendar connection status', 'calendar', 'recruitment.calendar.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('recruitment.calendar.manage')::uuid, 'Manage interview calendar connections', 'recruitment.calendar.manage', 'recruitment', 'manage', 'Connect or disconnect the company interview calendar mailbox', 'calendar', 'recruitment.calendar.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code IN ('recruitment.calendar.read', 'recruitment.calendar.manage')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code = 'recruitment.calendar.read'
WHERE r.code = 'HR_MANAGER'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
