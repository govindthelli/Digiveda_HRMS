-- Selfie decisions and a device-binding unlock. Existing rows are not changed.

ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "attendanceDeviceUnlockedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "attendance_selfie_reviews" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "attendanceId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "note" TEXT,
  "reviewedByEmployeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_selfie_reviews_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_selfie_reviews_attendanceId_key" ON "attendance_selfie_reviews"("attendanceId");
CREATE INDEX IF NOT EXISTS "attendance_selfie_reviews_companyId_idx" ON "attendance_selfie_reviews"("companyId");

DO $$ BEGIN
  ALTER TABLE "attendance_selfie_reviews" ADD CONSTRAINT "attendance_selfie_reviews_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "attendances"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "attendance_selfie_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_selfie_reviews" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_selfie_reviews_tenant_isolation ON "attendance_selfie_reviews";
CREATE POLICY attendance_selfie_reviews_tenant_isolation ON "attendance_selfie_reviews"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));
