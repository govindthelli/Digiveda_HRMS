-- Attendance schemes. Additive. Does not change existing rows.

CREATE TABLE IF NOT EXISTS "attendance_schemes" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "webSignIn" BOOLEAN NOT NULL DEFAULT true,
  "manualMobile" BOOLEAN NOT NULL DEFAULT false,
  "geofence" BOOLEAN NOT NULL DEFAULT true,
  "geoMark" BOOLEAN NOT NULL DEFAULT false,
  "selfie" BOOLEAN NOT NULL DEFAULT false,
  "gpsTracking" BOOLEAN NOT NULL DEFAULT false,
  "employeeFilter" JSONB,
  "effectiveFrom" DATE,
  "effectiveTo" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "attendance_schemes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "attendance_schemes_companyId_isActive_idx" ON "attendance_schemes"("companyId", "isActive");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_schemes_companyId_fkey') THEN
    ALTER TABLE "attendance_schemes" ADD CONSTRAINT "attendance_schemes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "attendance_schemes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_schemes" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_schemes_tenant_isolation ON "attendance_schemes";
CREATE POLICY attendance_schemes_tenant_isolation ON "attendance_schemes"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));
