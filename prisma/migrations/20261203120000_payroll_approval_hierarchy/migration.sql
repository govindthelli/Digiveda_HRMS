-- Additive payroll approval hierarchy. Existing runs and salaries stay valid.

ALTER TYPE "PayrollStatus" ADD VALUE IF NOT EXISTS 'SUBMITTED';
ALTER TYPE "PayrollStatus" ADD VALUE IF NOT EXISTS 'HR_ADMIN_APPROVED';

DO $$ BEGIN
  CREATE TYPE "SalaryRevisionStatus" AS ENUM ('DRAFT', 'PENDING_HR', 'PENDING_SUPER', 'APPROVED', 'REJECTED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_key" ON "users"("username");

ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "level" INTEGER NOT NULL DEFAULT 100;
UPDATE "roles" SET "level" = 1 WHERE "code" = 'SUPER_ADMIN' AND "level" = 100;
UPDATE "roles" SET "level" = 2 WHERE "code" = 'HR_ADMIN' AND "level" = 100;
UPDATE "roles" SET "level" = 3 WHERE "code" = 'HR_MANAGER' AND "level" = 100;

ALTER TABLE "employee_salaries" ADD COLUMN IF NOT EXISTS "approvalStatus" "SalaryRevisionStatus" NOT NULL DEFAULT 'APPROVED';

ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "submittedById" TEXT;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "hrApprovedById" TEXT;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "inputCutoffAt" TIMESTAMP(3);
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "inputsFrozenAt" TIMESTAMP(3);
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "varianceSnapshot" JSONB;

CREATE TABLE IF NOT EXISTS "payroll_approval_logs" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "payrollRunId" TEXT NOT NULL,
  "fromStatus" "PayrollStatus" NOT NULL,
  "toStatus" "PayrollStatus" NOT NULL,
  "actorId" TEXT,
  "actorUsername" TEXT,
  "role" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "isOverride" BOOLEAN NOT NULL DEFAULT false,
  "remarks" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_approval_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "payroll_approval_logs_companyId_payrollRunId_createdAt_idx"
  ON "payroll_approval_logs"("companyId", "payrollRunId", "createdAt");
CREATE INDEX IF NOT EXISTS "payroll_approval_logs_payrollRunId_idx"
  ON "payroll_approval_logs"("payrollRunId");

DO $$ BEGIN
  ALTER TABLE "payroll_approval_logs"
    ADD CONSTRAINT "payroll_approval_logs_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "payroll_approval_logs"
    ADD CONSTRAINT "payroll_approval_logs_payrollRunId_fkey"
    FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "payroll_approval_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_approval_logs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payroll_approval_logs_tenant_isolation ON "payroll_approval_logs";
CREATE POLICY payroll_approval_logs_tenant_isolation ON "payroll_approval_logs"
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR "companyId" = current_setting('app.current_company_id', true)
  );

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('b7a1e2c0-5a11-4f00-9a00-000000000127', 'Submit payroll runs', 'payroll.run.submit', 'payroll', 'update', 'Submit a processed payroll run for HR verification', 'run', 'payroll.run.submit', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000128', 'Verify payroll runs', 'payroll.run.verify', 'payroll', 'update', 'HR admin verification of a submitted payroll run', 'run', 'payroll.run.verify', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
