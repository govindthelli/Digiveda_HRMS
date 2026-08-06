-- ============================================================
-- MODULE 1 COMPLETION: Employee business-unit FK
-- Adds the canonical Employee -> BusinessUnit relationship while
-- preserving the legacy text label for existing reads/migration.
-- ============================================================

ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "businessUnitId" TEXT;

WITH resolved_business_units AS (
  SELECT
    e."id" AS "employeeId",
    bu."id" AS "businessUnitId",
    bu."name" AS "businessUnitName",
    ROW_NUMBER() OVER (
      PARTITION BY e."id"
      ORDER BY
        CASE
          WHEN btrim(e."businessUnit") = bu."id" THEN 1
          WHEN upper(btrim(e."businessUnit")) = upper(bu."code") THEN 2
          WHEN lower(btrim(e."businessUnit")) = lower(bu."name") THEN 3
          ELSE 4
        END,
        bu."createdAt" DESC
    ) AS rn
  FROM "employees" e
  JOIN "business_units" bu
    ON bu."companyId" = e."companyId"
   AND bu."deletedAt" IS NULL
   AND (
     btrim(e."businessUnit") = bu."id"
     OR upper(btrim(e."businessUnit")) = upper(bu."code")
     OR lower(btrim(e."businessUnit")) = lower(bu."name")
   )
  WHERE e."businessUnitId" IS NULL
    AND e."businessUnit" IS NOT NULL
    AND btrim(e."businessUnit") <> ''
)
UPDATE "employees" e
SET
  "businessUnitId" = r."businessUnitId",
  "businessUnit" = r."businessUnitName"
FROM resolved_business_units r
WHERE e."id" = r."employeeId"
  AND r.rn = 1;

CREATE INDEX IF NOT EXISTS "employees_businessUnitId_idx"
  ON "employees"("businessUnitId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employees_businessUnitId_fkey'
  ) THEN
    ALTER TABLE "employees"
      ADD CONSTRAINT "employees_businessUnitId_fkey"
      FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
