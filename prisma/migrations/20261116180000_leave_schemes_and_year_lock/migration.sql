-- Leave schemes, scheme assignments, and a year-end lock. Existing rows are not changed.

CREATE TABLE IF NOT EXISTS "leave_schemes" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "leave_schemes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "leave_schemes_companyId_code_key" ON "leave_schemes"("companyId", "code");
CREATE INDEX IF NOT EXISTS "leave_schemes_companyId_idx" ON "leave_schemes"("companyId");

CREATE TABLE IF NOT EXISTS "leave_scheme_types" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "schemeId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "leave_scheme_types_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "leave_scheme_types_schemeId_leaveTypeId_key" ON "leave_scheme_types"("schemeId", "leaveTypeId");
CREATE INDEX IF NOT EXISTS "leave_scheme_types_companyId_idx" ON "leave_scheme_types"("companyId");

CREATE TABLE IF NOT EXISTS "leave_scheme_assignments" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "schemeId" TEXT NOT NULL,
  "departmentId" TEXT,
  "gradeId" TEXT,
  "employeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "leave_scheme_assignments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "leave_scheme_assignments_companyId_idx" ON "leave_scheme_assignments"("companyId");
CREATE INDEX IF NOT EXISTS "leave_scheme_assignments_schemeId_idx" ON "leave_scheme_assignments"("schemeId");

CREATE TABLE IF NOT EXISTS "leave_year_locks" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedByEmployeeId" TEXT,
  CONSTRAINT "leave_year_locks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "leave_year_locks_companyId_year_key" ON "leave_year_locks"("companyId", "year");
CREATE INDEX IF NOT EXISTS "leave_year_locks_companyId_idx" ON "leave_year_locks"("companyId");

DO $$ BEGIN
  ALTER TABLE "leave_schemes" ADD CONSTRAINT "leave_schemes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_scheme_types" ADD CONSTRAINT "leave_scheme_types_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "leave_schemes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_scheme_types" ADD CONSTRAINT "leave_scheme_types_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_scheme_assignments" ADD CONSTRAINT "leave_scheme_assignments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_scheme_assignments" ADD CONSTRAINT "leave_scheme_assignments_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "leave_schemes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_scheme_assignments" ADD CONSTRAINT "leave_scheme_assignments_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_scheme_assignments" ADD CONSTRAINT "leave_scheme_assignments_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_scheme_assignments" ADD CONSTRAINT "leave_scheme_assignments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_year_locks" ADD CONSTRAINT "leave_year_locks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "leave_year_locks" ADD CONSTRAINT "leave_year_locks_lockedByEmployeeId_fkey" FOREIGN KEY ("lockedByEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "leave_schemes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_schemes" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_schemes_tenant_isolation ON "leave_schemes";
CREATE POLICY leave_schemes_tenant_isolation ON "leave_schemes"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "leave_scheme_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_scheme_types" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_scheme_types_tenant_isolation ON "leave_scheme_types";
CREATE POLICY leave_scheme_types_tenant_isolation ON "leave_scheme_types"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "leave_scheme_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_scheme_assignments" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_scheme_assignments_tenant_isolation ON "leave_scheme_assignments";
CREATE POLICY leave_scheme_assignments_tenant_isolation ON "leave_scheme_assignments"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

ALTER TABLE "leave_year_locks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_year_locks" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_year_locks_tenant_isolation ON "leave_year_locks";
CREATE POLICY leave_year_locks_tenant_isolation ON "leave_year_locks"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('c3d0a100-0000-4000-8000-000000000101', 'Read leave schemes', 'leave.scheme.read', 'leave', 'read', 'Read leave schemes', 'scheme', 'leave.scheme.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('c3d0a100-0000-4000-8000-000000000102', 'Manage leave schemes', 'leave.scheme.manage', 'leave', 'update', 'Create leave schemes and assignments', 'scheme', 'leave.scheme.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('c3d0a100-0000-4000-8000-000000000103', 'Grant leave days', 'leave.balance.grant', 'leave', 'update', 'Grant or deduct leave days with a reason', 'balance', 'leave.balance.grant', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('c3d0a100-0000-4000-8000-000000000104', 'Lock a leave year', 'leave.year.lock', 'leave', 'update', 'Lock a leave year so carry-forward will not run', 'year', 'leave.year.lock', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code IN ('leave.scheme.read', 'leave.scheme.manage', 'leave.balance.grant', 'leave.year.lock')
  AND r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
