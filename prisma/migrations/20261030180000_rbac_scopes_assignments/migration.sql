-- Additive RBAC: scopes, extra role assignments, time-bound delegation.
-- Does not drop, rename, or rewrite existing role/permission/user rows.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AccessScope') THEN
    CREATE TYPE "AccessScope" AS ENUM ('OWN', 'TEAM', 'DEPARTMENT', 'LOCATION', 'COMPANY');
  END IF;
END $$;

ALTER TABLE "permissions"
  ADD COLUMN IF NOT EXISTS "resource" TEXT,
  ADD COLUMN IF NOT EXISTS "canonicalKey" TEXT,
  ADD COLUMN IF NOT EXISTS "defaultScope" "AccessScope" NOT NULL DEFAULT 'COMPANY';

CREATE UNIQUE INDEX IF NOT EXISTS "permissions_canonicalKey_key" ON "permissions"("canonicalKey");
CREATE INDEX IF NOT EXISTS "permissions_canonicalKey_idx" ON "permissions"("canonicalKey");

ALTER TABLE "role_permissions"
  ADD COLUMN IF NOT EXISTS "scope" "AccessScope" NOT NULL DEFAULT 'COMPANY';

CREATE TABLE IF NOT EXISTS "user_role_assignments" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "roleId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endsAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "assignedById" TEXT,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_role_assignments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "user_role_assignments_userId_isActive_idx" ON "user_role_assignments"("userId", "isActive");
CREATE INDEX IF NOT EXISTS "user_role_assignments_roleId_idx" ON "user_role_assignments"("roleId");
CREATE INDEX IF NOT EXISTS "user_role_assignments_companyId_idx" ON "user_role_assignments"("companyId");
CREATE INDEX IF NOT EXISTS "user_role_assignments_endsAt_idx" ON "user_role_assignments"("endsAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignments_userId_fkey') THEN
    ALTER TABLE "user_role_assignments"
      ADD CONSTRAINT "user_role_assignments_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignments_roleId_fkey') THEN
    ALTER TABLE "user_role_assignments"
      ADD CONSTRAINT "user_role_assignments_roleId_fkey"
      FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignments_companyId_fkey') THEN
    ALTER TABLE "user_role_assignments"
      ADD CONSTRAINT "user_role_assignments_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "role_delegations" (
  "id" TEXT NOT NULL,
  "grantorUserId" TEXT NOT NULL,
  "granteeUserId" TEXT NOT NULL,
  "roleId" TEXT,
  "permissionId" TEXT,
  "companyId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "role_delegations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "role_delegations_granteeUserId_isActive_endsAt_idx" ON "role_delegations"("granteeUserId", "isActive", "endsAt");
CREATE INDEX IF NOT EXISTS "role_delegations_grantorUserId_idx" ON "role_delegations"("grantorUserId");
CREATE INDEX IF NOT EXISTS "role_delegations_companyId_idx" ON "role_delegations"("companyId");
CREATE INDEX IF NOT EXISTS "role_delegations_roleId_idx" ON "role_delegations"("roleId");
CREATE INDEX IF NOT EXISTS "role_delegations_permissionId_idx" ON "role_delegations"("permissionId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_delegations_grantorUserId_fkey') THEN
    ALTER TABLE "role_delegations"
      ADD CONSTRAINT "role_delegations_grantorUserId_fkey"
      FOREIGN KEY ("grantorUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_delegations_granteeUserId_fkey') THEN
    ALTER TABLE "role_delegations"
      ADD CONSTRAINT "role_delegations_granteeUserId_fkey"
      FOREIGN KEY ("granteeUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_delegations_roleId_fkey') THEN
    ALTER TABLE "role_delegations"
      ADD CONSTRAINT "role_delegations_roleId_fkey"
      FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_delegations_permissionId_fkey') THEN
    ALTER TABLE "role_delegations"
      ADD CONSTRAINT "role_delegations_permissionId_fkey"
      FOREIGN KEY ("permissionId") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_delegations_companyId_fkey') THEN
    ALTER TABLE "role_delegations"
      ADD CONSTRAINT "role_delegations_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "user_role_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_role_assignments" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_role_assignments_tenant_isolation ON "user_role_assignments";
CREATE POLICY user_role_assignments_tenant_isolation ON "user_role_assignments"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

ALTER TABLE "role_delegations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_delegations" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS role_delegations_tenant_isolation ON "role_delegations";
CREATE POLICY role_delegations_tenant_isolation ON "role_delegations"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- Catalog inserts only. Existing permission rows are left unchanged.
INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('a1000000-0000-4000-8000-000000000001', 'Assign IAM role', 'iam.role.assign', 'iam', 'assign', 'Assign an extra role to a user', 'role', 'iam.role.assign', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000002', 'Delegate IAM role', 'iam.role.delegate', 'iam', 'delegate', 'Delegate a role or permission for a date range', 'role', 'iam.role.delegate', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000003', 'Read IAM permission', 'iam.permission.read', 'iam', 'read', 'Read permission catalog and grants', 'permission', 'iam.permission.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000004', 'Assign performance review', 'performance.review.assign', 'performance', 'assign', 'Assign a reviewer or cycle assessor', 'review', 'performance.review.assign', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000005', 'Assign performance goal', 'performance.goal.assign', 'performance', 'assign', 'Assign a goal or goal plan', 'goal', 'performance.goal.assign', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000006', 'Request 360 evaluation', 'performance.360.request', 'performance', 'request', 'Request a 360 evaluation', '360', 'performance.360.request', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000007', 'Create project assignment', 'project.assignment.create', 'project', 'create', 'Assign an employee to a project', 'assignment', 'project.assignment.create', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
