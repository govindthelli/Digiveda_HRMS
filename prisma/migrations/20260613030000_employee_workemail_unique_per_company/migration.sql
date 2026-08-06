-- DATA: Enforce uniqueness of Employee.workEmail within a company.
--
-- workEmail was only indexed (no unique constraint), so two ACTIVE employees in the
-- same company could hold the identical corporate email. Work email is the
-- identity/notification key (SSO/SCIM mapping, payslip delivery), so duplicates
-- cause mis-delivery, ambiguous lookups, and mapping collisions.
--
-- The constraint is a PARTIAL, case-insensitive unique index (Prisma cannot express
-- this, so it is raw SQL):
--   * scoped to ("companyId", lower("workEmail"))
--   * only over rows where workEmail IS NOT NULL (the column is nullable)
--   * only over ACTIVE employees ("isActive" = true) — the Employee model has no
--     deletedAt column; a terminated/inactive employee must not block re-issuing
--     the same corporate address to a new active hire.
--
-- Validate-then-enforce (mirrors 20260315110000_add_data_integrity_check_constraints):
-- fail loudly with a clear message if existing data already violates the rule, so
-- the duplicate is fixed deliberately rather than the migration aborting opaquely.

DO $$
DECLARE
  duplicate_count bigint;
BEGIN
  SELECT COUNT(*) INTO duplicate_count
  FROM (
    SELECT 1
    FROM "employees"
    WHERE "workEmail" IS NOT NULL
      AND "isActive" = true
    GROUP BY "companyId", lower("workEmail")
    HAVING COUNT(*) > 1
  ) dups;

  IF duplicate_count > 0 THEN
    RAISE EXCEPTION
      'Cannot enforce per-company work-email uniqueness: % (companyId, lower(workEmail)) group(s) have more than one active employee. Resolve the duplicates before deploying.',
      duplicate_count;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "employees_companyId_workEmail_key"
  ON "employees" ("companyId", lower("workEmail"))
  WHERE "workEmail" IS NOT NULL AND "isActive" = true;
