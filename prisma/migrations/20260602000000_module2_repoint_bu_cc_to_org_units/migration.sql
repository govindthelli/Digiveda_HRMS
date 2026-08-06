-- Module 2 gap fix: repoint employee Business Unit and Cost Center assignment
-- from the dead dedicated tables (business_units / cost_centers) to the
-- canonical organization_units table (unitType = BUSINESS_UNIT / COST_CENTER),
-- which is what the organization-structure UI actually manages.

-- 1. Null out any references that no longer resolve to an organization_unit,
--    so re-pointing the foreign keys cannot fail. (These columns were only ever
--    populated from the dedicated tables, which are never written to, so in
--    practice they are already NULL.)
UPDATE "employees"
SET "businessUnitId" = NULL
WHERE "businessUnitId" IS NOT NULL
  AND "businessUnitId" NOT IN (SELECT "id" FROM "organization_units");

UPDATE "employees"
SET "costCenterId" = NULL
WHERE "costCenterId" IS NOT NULL
  AND "costCenterId" NOT IN (SELECT "id" FROM "organization_units");

-- 2. Business Unit FK -> organization_units
ALTER TABLE "employees" DROP CONSTRAINT IF EXISTS "employees_businessUnitId_fkey";
ALTER TABLE "employees" ADD CONSTRAINT "employees_businessUnitId_fkey"
  FOREIGN KEY ("businessUnitId") REFERENCES "organization_units"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Cost Center FK -> organization_units
ALTER TABLE "employees" DROP CONSTRAINT IF EXISTS "employees_costCenterId_fkey";
ALTER TABLE "employees" ADD CONSTRAINT "employees_costCenterId_fkey"
  FOREIGN KEY ("costCenterId") REFERENCES "organization_units"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
