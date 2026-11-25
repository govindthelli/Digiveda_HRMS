-- One roster cell per employee per day. Additive. Does not change existing rows.

CREATE TABLE IF NOT EXISTS "shift_day_overrides" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "shiftId" TEXT,
  "weeklyOff" BOOLEAN NOT NULL DEFAULT false,
  "reason" TEXT,
  "createdByEmployeeId" TEXT,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shift_day_overrides_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "shift_day_overrides_employeeId_date_key" ON "shift_day_overrides"("employeeId", "date");
CREATE INDEX IF NOT EXISTS "shift_day_overrides_companyId_date_idx" ON "shift_day_overrides"("companyId", "date");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_day_overrides_companyId_fkey') THEN
    ALTER TABLE "shift_day_overrides" ADD CONSTRAINT "shift_day_overrides_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_day_overrides_employeeId_fkey') THEN
    ALTER TABLE "shift_day_overrides" ADD CONSTRAINT "shift_day_overrides_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_day_overrides_shiftId_fkey') THEN
    ALTER TABLE "shift_day_overrides" ADD CONSTRAINT "shift_day_overrides_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "shift_day_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_day_overrides" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shift_day_overrides_tenant_isolation ON "shift_day_overrides";
CREATE POLICY shift_day_overrides_tenant_isolation ON "shift_day_overrides"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));
