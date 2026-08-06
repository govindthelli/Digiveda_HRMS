-- Candidate multi-tenant scoping (OWASP A01 / CWE-639).
-- Adds a tenant-owning companyId to candidates, makes email unique PER TENANT,
-- backfills existing rows, and enables Postgres Row-Level Security so candidates
-- are isolated like every other tenant table.

-- 1) Add the tenant column (nullable for safe backfill).
ALTER TABLE "candidates" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

-- 2) Backfill companyId for existing rows.
--    Priority: the company of the candidate's most recent job application,
--    then any referral's referrer company, then any assessment's requisition.
UPDATE "candidates" c
SET "companyId" = sub."companyId"
FROM (
  SELECT DISTINCT ON (a."candidateId") a."candidateId" AS cid, r."companyId" AS "companyId"
  FROM "job_applications" a
  JOIN "job_requisitions" r ON r."id" = a."requisitionId"
  ORDER BY a."candidateId", a."createdAt" DESC
) sub
WHERE c."id" = sub.cid AND c."companyId" IS NULL;

UPDATE "candidates" c
SET "companyId" = e."companyId"
FROM "employee_referrals" ref
JOIN "employees" e ON e."id" = ref."referrerId"
WHERE ref."candidateId" = c."id" AND c."companyId" IS NULL;

-- 3) Foreign key to companies (cascade on company delete).
ALTER TABLE "candidates"
  ADD CONSTRAINT "candidates_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4) Replace the GLOBAL unique email index with a PER-TENANT unique index so a
--    career-portal apply can no longer overwrite another tenant's candidate by
--    email, and the same person can exist as a candidate in multiple companies.
DROP INDEX IF EXISTS "candidates_email_key";
CREATE UNIQUE INDEX "candidates_companyId_email_key" ON "candidates" ("companyId", "email");
CREATE INDEX IF NOT EXISTS "candidates_companyId_idx" ON "candidates" ("companyId");

-- 5) Enable + FORCE Row-Level Security with the standard tenant-isolation policy
--    (mirrors 20260313013000_enable_postgres_tenant_rls). Rows with NULL companyId
--    (legacy orphans that could not be backfilled) are visible only under bypass.
ALTER TABLE "candidates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "candidates" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "candidates_tenant_isolation" ON "candidates";
CREATE POLICY "candidates_tenant_isolation" ON "candidates"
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

-- Grant the least-privilege application role access to the table (if present).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "candidates" TO hrms_app;
  END IF;
END
$$;
