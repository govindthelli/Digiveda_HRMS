ALTER TABLE "receipt_scans"
ADD COLUMN "companyId" TEXT;

UPDATE "receipt_scans" AS rs
SET "companyId" = e."companyId"
FROM "employees" AS e
WHERE e."id" = rs."scannedById"
  AND rs."companyId" IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "receipt_scans"
    WHERE "companyId" IS NULL
  ) THEN
    RAISE EXCEPTION 'Unable to backfill companyId for receipt_scans';
  END IF;
END $$;

ALTER TABLE "receipt_scans"
ALTER COLUMN "companyId" SET NOT NULL;

CREATE INDEX "receipt_scans_companyId_idx" ON "receipt_scans"("companyId");

ALTER TABLE "receipt_scans"
ADD CONSTRAINT "receipt_scans_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;
