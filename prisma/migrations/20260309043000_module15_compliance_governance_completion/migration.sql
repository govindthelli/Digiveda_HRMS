-- DropIndex
DROP INDEX IF EXISTS "data_breach_incidents_incidentCode_key";

-- DropIndex
DROP INDEX IF EXISTS "data_subject_requests_employeeId_status_idx";

-- DropIndex
DROP INDEX IF EXISTS "employee_consent_records_employeeId_consentType_idx";

-- DropIndex
DROP INDEX IF EXISTS "internal_compliance_audits_auditCode_key";

-- DropIndex
DROP INDEX IF EXISTS "privacy_impact_assessments_assessmentCode_key";

-- DropIndex
DROP INDEX IF EXISTS "statutory_compliance_requirements_complianceCode_key";

-- AlterTable
ALTER TABLE "audit_logs"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT;

ALTER TABLE "employee_consent_records"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT;

ALTER TABLE "data_subject_requests"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT,
  ADD COLUMN IF NOT EXISTS "fulfillmentArtifactMimeType" TEXT,
  ADD COLUMN IF NOT EXISTS "fulfillmentArtifactPath" TEXT,
  ADD COLUMN IF NOT EXISTS "resolutionData" JSONB;

ALTER TABLE "document_form_submissions"
  ALTER COLUMN "updatedAt" DROP DEFAULT;

ALTER TABLE "document_form_templates"
  ALTER COLUMN "updatedAt" DROP DEFAULT;

UPDATE "employee_consent_records" AS record
SET "companyId" = employee."companyId"
FROM "employees" AS employee
WHERE employee."id" = record."employeeId"
  AND record."companyId" IS NULL;

UPDATE "data_subject_requests" AS request
SET "companyId" = employee."companyId"
FROM "employees" AS employee
WHERE employee."id" = request."employeeId"
  AND request."companyId" IS NULL;

DO $$
DECLARE
  unresolved_consents INTEGER;
  unresolved_data_requests INTEGER;
BEGIN
  SELECT COUNT(*)
  INTO unresolved_consents
  FROM "employee_consent_records"
  WHERE "companyId" IS NULL;

  IF unresolved_consents > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % employee consent records.', unresolved_consents;
  END IF;

  SELECT COUNT(*)
  INTO unresolved_data_requests
  FROM "data_subject_requests"
  WHERE "companyId" IS NULL;

  IF unresolved_data_requests > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % data subject requests.', unresolved_data_requests;
  END IF;
END $$;

ALTER TABLE "employee_consent_records"
  ALTER COLUMN "companyId" SET NOT NULL;

ALTER TABLE "data_subject_requests"
  ALTER COLUMN "companyId" SET NOT NULL;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "audit_logs_companyId_idx" ON "audit_logs"("companyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "audit_logs_companyId_createdAt_idx" ON "audit_logs"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "data_breach_incidents_companyId_incidentCode_key"
  ON "data_breach_incidents"("companyId", "incidentCode");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "data_subject_requests_companyId_employeeId_status_idx"
  ON "data_subject_requests"("companyId", "employeeId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "data_subject_requests_companyId_status_idx"
  ON "data_subject_requests"("companyId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "employee_consent_records_companyId_employeeId_consentType_idx"
  ON "employee_consent_records"("companyId", "employeeId", "consentType");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "employee_consent_records_companyId_status_idx"
  ON "employee_consent_records"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "internal_compliance_audits_companyId_auditCode_key"
  ON "internal_compliance_audits"("companyId", "auditCode");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "privacy_impact_assessments_companyId_assessmentCode_key"
  ON "privacy_impact_assessments"("companyId", "assessmentCode");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "statutory_compliance_requirements_companyId_complianceCode_key"
  ON "statutory_compliance_requirements"("companyId", "complianceCode");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'audit_logs_companyId_fkey'
  ) THEN
    ALTER TABLE "audit_logs"
      ADD CONSTRAINT "audit_logs_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'employee_consent_records_companyId_fkey'
  ) THEN
    ALTER TABLE "employee_consent_records"
      ADD CONSTRAINT "employee_consent_records_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'data_subject_requests_companyId_fkey'
  ) THEN
    ALTER TABLE "data_subject_requests"
      ADD CONSTRAINT "data_subject_requests_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'statutory_compliance_requirements_companyId_fkey'
  ) THEN
    ALTER TABLE "statutory_compliance_requirements"
      ADD CONSTRAINT "statutory_compliance_requirements_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'data_breach_incidents_companyId_fkey'
  ) THEN
    ALTER TABLE "data_breach_incidents"
      ADD CONSTRAINT "data_breach_incidents_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'privacy_impact_assessments_companyId_fkey'
  ) THEN
    ALTER TABLE "privacy_impact_assessments"
      ADD CONSTRAINT "privacy_impact_assessments_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
