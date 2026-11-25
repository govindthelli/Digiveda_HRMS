-- Additive attendance and leave foundation. Does not drop, rename, or rewrite existing rows.

ALTER TYPE "CheckInMethod" ADD VALUE IF NOT EXISTS 'GEOMARK';
ALTER TYPE "AttendanceStatus" ADD VALUE IF NOT EXISTS 'ON_DUTY';
ALTER TYPE "AttendanceStatus" ADD VALUE IF NOT EXISTS 'MISSING_PUNCH';

ALTER TABLE "shifts" ADD COLUMN IF NOT EXISTS "halfDayMinimumHours" DECIMAL(4,2);
ALTER TABLE "attendances" ADD COLUMN IF NOT EXISTS "reverseGeocodedAddress" TEXT;
ALTER TABLE "attendances" ADD COLUMN IF NOT EXISTS "spoofFlags" JSONB;
ALTER TABLE "attendances" ADD COLUMN IF NOT EXISTS "clientClockAt" TIMESTAMP(3);
ALTER TABLE "leave_types" ADD COLUMN IF NOT EXISTS "sandwichRule" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "leave_types" ADD COLUMN IF NOT EXISTS "excludeWeeklyOff" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "company_feature_entitlements" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "featureKey" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "company_feature_entitlements_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "company_feature_entitlements_companyId_featureKey_key" ON "company_feature_entitlements"("companyId", "featureKey");
CREATE INDEX IF NOT EXISTS "company_feature_entitlements_companyId_idx" ON "company_feature_entitlements"("companyId");

CREATE TABLE IF NOT EXISTS "attendance_month_locks" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedByEmployeeId" TEXT,
  "unlockedAt" TIMESTAMP(3),
  "unlockReason" TEXT,
  CONSTRAINT "attendance_month_locks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_month_locks_companyId_year_month_key" ON "attendance_month_locks"("companyId", "year", "month");
CREATE INDEX IF NOT EXISTS "attendance_month_locks_companyId_idx" ON "attendance_month_locks"("companyId");

CREATE TABLE IF NOT EXISTS "payroll_lop_inputs" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "lopDays" DECIMAL(6,2) NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'ATTENDANCE',
  "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_lop_inputs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_lop_inputs_employeeId_year_month_source_key" ON "payroll_lop_inputs"("employeeId", "year", "month", "source");
CREATE INDEX IF NOT EXISTS "payroll_lop_inputs_companyId_year_month_idx" ON "payroll_lop_inputs"("companyId", "year", "month");

CREATE TABLE IF NOT EXISTS "employee_device_bindings" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "boundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "employee_device_bindings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "employee_device_bindings_employeeId_deviceId_key" ON "employee_device_bindings"("employeeId", "deviceId");
CREATE INDEX IF NOT EXISTS "employee_device_bindings_companyId_idx" ON "employee_device_bindings"("companyId");

CREATE TABLE IF NOT EXISTS "tracking_consents" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "policyVersion" TEXT NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "tracking_consents_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tracking_consents_companyId_employeeId_idx" ON "tracking_consents"("companyId", "employeeId");

CREATE TABLE IF NOT EXISTS "tracking_sessions" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3),
  "source" TEXT NOT NULL DEFAULT 'DUTY',
  CONSTRAINT "tracking_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tracking_sessions_companyId_employeeId_startedAt_idx" ON "tracking_sessions"("companyId", "employeeId", "startedAt");

CREATE TABLE IF NOT EXISTS "tracking_points" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL,
  "latitude" DECIMAL(10,8) NOT NULL,
  "longitude" DECIMAL(11,8) NOT NULL,
  "accuracyMeters" DECIMAL(8,2),
  "batteryPercent" INTEGER,
  "source" TEXT,
  "dedupeKey" TEXT NOT NULL,
  CONSTRAINT "tracking_points_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "tracking_points_sessionId_dedupeKey_key" ON "tracking_points"("sessionId", "dedupeKey");
CREATE INDEX IF NOT EXISTS "tracking_points_companyId_employeeId_recordedAt_idx" ON "tracking_points"("companyId", "employeeId", "recordedAt");

CREATE TABLE IF NOT EXISTS "tracking_access_audits" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "sessionId" TEXT,
  "viewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "purpose" TEXT NOT NULL,
  CONSTRAINT "tracking_access_audits_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tracking_access_audits_companyId_employeeId_viewedAt_idx" ON "tracking_access_audits"("companyId", "employeeId", "viewedAt");

CREATE TABLE IF NOT EXISTS "attendance_kiosks" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "locationId" TEXT,
  "name" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_kiosks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "attendance_kiosks_companyId_idx" ON "attendance_kiosks"("companyId");

CREATE TABLE IF NOT EXISTS "on_duty_requests" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "fromDate" DATE NOT NULL,
  "toDate" DATE NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
  "approverId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "comments" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "on_duty_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "on_duty_requests_companyId_status_idx" ON "on_duty_requests"("companyId", "status");
CREATE INDEX IF NOT EXISTS "on_duty_requests_employeeId_fromDate_idx" ON "on_duty_requests"("employeeId", "fromDate");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_feature_entitlements_companyId_fkey') THEN
    ALTER TABLE "company_feature_entitlements" ADD CONSTRAINT "company_feature_entitlements_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_month_locks_companyId_fkey') THEN
    ALTER TABLE "attendance_month_locks" ADD CONSTRAINT "attendance_month_locks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_lop_inputs_companyId_fkey') THEN
    ALTER TABLE "payroll_lop_inputs" ADD CONSTRAINT "payroll_lop_inputs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_lop_inputs_employeeId_fkey') THEN
    ALTER TABLE "payroll_lop_inputs" ADD CONSTRAINT "payroll_lop_inputs_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_device_bindings_employeeId_fkey') THEN
    ALTER TABLE "employee_device_bindings" ADD CONSTRAINT "employee_device_bindings_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tracking_consents_companyId_fkey') THEN
    ALTER TABLE "tracking_consents" ADD CONSTRAINT "tracking_consents_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tracking_consents_employeeId_fkey') THEN
    ALTER TABLE "tracking_consents" ADD CONSTRAINT "tracking_consents_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tracking_sessions_companyId_fkey') THEN
    ALTER TABLE "tracking_sessions" ADD CONSTRAINT "tracking_sessions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tracking_sessions_employeeId_fkey') THEN
    ALTER TABLE "tracking_sessions" ADD CONSTRAINT "tracking_sessions_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tracking_points_sessionId_fkey') THEN
    ALTER TABLE "tracking_points" ADD CONSTRAINT "tracking_points_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_kiosks_companyId_fkey') THEN
    ALTER TABLE "attendance_kiosks" ADD CONSTRAINT "attendance_kiosks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'on_duty_requests_employeeId_fkey') THEN
    ALTER TABLE "on_duty_requests" ADD CONSTRAINT "on_duty_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "company_feature_entitlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_feature_entitlements" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_feature_entitlements_tenant_isolation ON "company_feature_entitlements";
CREATE POLICY company_feature_entitlements_tenant_isolation ON "company_feature_entitlements"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "attendance_month_locks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_month_locks" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_month_locks_tenant_isolation ON "attendance_month_locks";
CREATE POLICY attendance_month_locks_tenant_isolation ON "attendance_month_locks"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "payroll_lop_inputs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_lop_inputs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payroll_lop_inputs_tenant_isolation ON "payroll_lop_inputs";
CREATE POLICY payroll_lop_inputs_tenant_isolation ON "payroll_lop_inputs"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "employee_device_bindings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_device_bindings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS employee_device_bindings_tenant_isolation ON "employee_device_bindings";
CREATE POLICY employee_device_bindings_tenant_isolation ON "employee_device_bindings"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "tracking_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tracking_consents" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tracking_consents_tenant_isolation ON "tracking_consents";
CREATE POLICY tracking_consents_tenant_isolation ON "tracking_consents"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "tracking_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tracking_sessions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tracking_sessions_tenant_isolation ON "tracking_sessions";
CREATE POLICY tracking_sessions_tenant_isolation ON "tracking_sessions"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "tracking_points" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tracking_points" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tracking_points_tenant_isolation ON "tracking_points";
CREATE POLICY tracking_points_tenant_isolation ON "tracking_points"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "tracking_access_audits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tracking_access_audits" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tracking_access_audits_tenant_isolation ON "tracking_access_audits";
CREATE POLICY tracking_access_audits_tenant_isolation ON "tracking_access_audits"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "attendance_kiosks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_kiosks" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_kiosks_tenant_isolation ON "attendance_kiosks";
CREATE POLICY attendance_kiosks_tenant_isolation ON "attendance_kiosks"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "on_duty_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "on_duty_requests" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS on_duty_requests_tenant_isolation ON "on_duty_requests";
CREATE POLICY on_duty_requests_tenant_isolation ON "on_duty_requests"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));
