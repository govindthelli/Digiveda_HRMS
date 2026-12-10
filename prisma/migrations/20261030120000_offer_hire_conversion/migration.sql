ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "salaryStructureId" TEXT;
ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "hiredEmployeeId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "offers_hiredEmployeeId_key" ON "offers"("hiredEmployeeId");
CREATE INDEX IF NOT EXISTS "offers_salaryStructureId_idx" ON "offers"("salaryStructureId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offers_salaryStructureId_fkey'
  ) THEN
    ALTER TABLE "offers"
      ADD CONSTRAINT "offers_salaryStructureId_fkey"
      FOREIGN KEY ("salaryStructureId") REFERENCES "salary_structures"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offers_hiredEmployeeId_fkey'
  ) THEN
    ALTER TABLE "offers"
      ADD CONSTRAINT "offers_hiredEmployeeId_fkey"
      FOREIGN KEY ("hiredEmployeeId") REFERENCES "employees"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
