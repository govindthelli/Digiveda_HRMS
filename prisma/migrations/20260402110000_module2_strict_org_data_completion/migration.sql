-- ============================================================
-- MODULE 2 STRICT ORGANIZATION DATA COMPLETION
-- Adds missing budget/headcount/effective date fields to
-- departments, divisions, and cost centers, and creates
-- dedicated master tables for business units, profit centers,
-- and teams.
-- ============================================================

ALTER TABLE "departments"
  ADD COLUMN IF NOT EXISTS "budgetAmount" DECIMAL(15,2),
  ADD COLUMN IF NOT EXISTS "headcountLimit" INTEGER,
  ADD COLUMN IF NOT EXISTS "effectiveFrom" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "effectiveTo" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "customAttributes" JSONB;

ALTER TABLE "divisions"
  ADD COLUMN IF NOT EXISTS "budgetAmount" DECIMAL(15,2),
  ADD COLUMN IF NOT EXISTS "headcountLimit" INTEGER,
  ADD COLUMN IF NOT EXISTS "effectiveFrom" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "effectiveTo" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "customAttributes" JSONB,
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "createdBy" TEXT,
  ADD COLUMN IF NOT EXISTS "updatedBy" TEXT;

ALTER TABLE "cost_centers"
  ADD COLUMN IF NOT EXISTS "parentId" TEXT,
  ADD COLUMN IF NOT EXISTS "headId" TEXT,
  ADD COLUMN IF NOT EXISTS "headcountLimit" INTEGER,
  ADD COLUMN IF NOT EXISTS "effectiveFrom" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "effectiveTo" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "customAttributes" JSONB,
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "createdBy" TEXT,
  ADD COLUMN IF NOT EXISTS "updatedBy" TEXT;

CREATE INDEX IF NOT EXISTS "departments_companyId_deletedAt_idx"
  ON "departments"("companyId", "deletedAt");
CREATE INDEX IF NOT EXISTS "divisions_deletedAt_idx"
  ON "divisions"("deletedAt");
CREATE INDEX IF NOT EXISTS "divisions_companyId_deletedAt_idx"
  ON "divisions"("companyId", "deletedAt");
CREATE INDEX IF NOT EXISTS "cost_centers_parentId_idx"
  ON "cost_centers"("parentId");
CREATE INDEX IF NOT EXISTS "cost_centers_headId_idx"
  ON "cost_centers"("headId");
CREATE INDEX IF NOT EXISTS "cost_centers_deletedAt_idx"
  ON "cost_centers"("deletedAt");
CREATE INDEX IF NOT EXISTS "cost_centers_companyId_deletedAt_idx"
  ON "cost_centers"("companyId", "deletedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cost_centers_parentId_fkey'
  ) THEN
    ALTER TABLE "cost_centers"
      ADD CONSTRAINT "cost_centers_parentId_fkey"
      FOREIGN KEY ("parentId") REFERENCES "cost_centers"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cost_centers_headId_fkey'
  ) THEN
    ALTER TABLE "cost_centers"
      ADD CONSTRAINT "cost_centers_headId_fkey"
      FOREIGN KEY ("headId") REFERENCES "employees"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "business_units" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "parentId" TEXT,
  "headId" TEXT,
  "budgetAmount" DECIMAL(15,2),
  "headcountLimit" INTEGER,
  "effectiveFrom" TIMESTAMP(3),
  "effectiveTo" TIMESTAMP(3),
  "customAttributes" JSONB,
  "companyId" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "updatedBy" TEXT,
  CONSTRAINT "business_units_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "business_units_code_companyId_key"
  ON "business_units"("code", "companyId");
CREATE INDEX IF NOT EXISTS "business_units_companyId_idx"
  ON "business_units"("companyId");
CREATE INDEX IF NOT EXISTS "business_units_parentId_idx"
  ON "business_units"("parentId");
CREATE INDEX IF NOT EXISTS "business_units_headId_idx"
  ON "business_units"("headId");
CREATE INDEX IF NOT EXISTS "business_units_isActive_idx"
  ON "business_units"("isActive");
CREATE INDEX IF NOT EXISTS "business_units_companyId_isActive_idx"
  ON "business_units"("companyId", "isActive");
CREATE INDEX IF NOT EXISTS "business_units_deletedAt_idx"
  ON "business_units"("deletedAt");
CREATE INDEX IF NOT EXISTS "business_units_companyId_deletedAt_idx"
  ON "business_units"("companyId", "deletedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'business_units_parentId_fkey'
  ) THEN
    ALTER TABLE "business_units"
      ADD CONSTRAINT "business_units_parentId_fkey"
      FOREIGN KEY ("parentId") REFERENCES "business_units"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'business_units_headId_fkey'
  ) THEN
    ALTER TABLE "business_units"
      ADD CONSTRAINT "business_units_headId_fkey"
      FOREIGN KEY ("headId") REFERENCES "employees"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'business_units_companyId_fkey'
  ) THEN
    ALTER TABLE "business_units"
      ADD CONSTRAINT "business_units_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "profit_centers" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "parentId" TEXT,
  "headId" TEXT,
  "budgetAmount" DECIMAL(15,2),
  "headcountLimit" INTEGER,
  "effectiveFrom" TIMESTAMP(3),
  "effectiveTo" TIMESTAMP(3),
  "customAttributes" JSONB,
  "companyId" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "updatedBy" TEXT,
  CONSTRAINT "profit_centers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "profit_centers_code_companyId_key"
  ON "profit_centers"("code", "companyId");
CREATE INDEX IF NOT EXISTS "profit_centers_companyId_idx"
  ON "profit_centers"("companyId");
CREATE INDEX IF NOT EXISTS "profit_centers_parentId_idx"
  ON "profit_centers"("parentId");
CREATE INDEX IF NOT EXISTS "profit_centers_headId_idx"
  ON "profit_centers"("headId");
CREATE INDEX IF NOT EXISTS "profit_centers_isActive_idx"
  ON "profit_centers"("isActive");
CREATE INDEX IF NOT EXISTS "profit_centers_companyId_isActive_idx"
  ON "profit_centers"("companyId", "isActive");
CREATE INDEX IF NOT EXISTS "profit_centers_deletedAt_idx"
  ON "profit_centers"("deletedAt");
CREATE INDEX IF NOT EXISTS "profit_centers_companyId_deletedAt_idx"
  ON "profit_centers"("companyId", "deletedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profit_centers_parentId_fkey'
  ) THEN
    ALTER TABLE "profit_centers"
      ADD CONSTRAINT "profit_centers_parentId_fkey"
      FOREIGN KEY ("parentId") REFERENCES "profit_centers"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profit_centers_headId_fkey'
  ) THEN
    ALTER TABLE "profit_centers"
      ADD CONSTRAINT "profit_centers_headId_fkey"
      FOREIGN KEY ("headId") REFERENCES "employees"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profit_centers_companyId_fkey'
  ) THEN
    ALTER TABLE "profit_centers"
      ADD CONSTRAINT "profit_centers_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "teams" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "parentId" TEXT,
  "headId" TEXT,
  "budgetAmount" DECIMAL(15,2),
  "headcountLimit" INTEGER,
  "effectiveFrom" TIMESTAMP(3),
  "effectiveTo" TIMESTAMP(3),
  "customAttributes" JSONB,
  "companyId" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "updatedBy" TEXT,
  CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "teams_code_companyId_key"
  ON "teams"("code", "companyId");
CREATE INDEX IF NOT EXISTS "teams_companyId_idx"
  ON "teams"("companyId");
CREATE INDEX IF NOT EXISTS "teams_parentId_idx"
  ON "teams"("parentId");
CREATE INDEX IF NOT EXISTS "teams_headId_idx"
  ON "teams"("headId");
CREATE INDEX IF NOT EXISTS "teams_isActive_idx"
  ON "teams"("isActive");
CREATE INDEX IF NOT EXISTS "teams_companyId_isActive_idx"
  ON "teams"("companyId", "isActive");
CREATE INDEX IF NOT EXISTS "teams_deletedAt_idx"
  ON "teams"("deletedAt");
CREATE INDEX IF NOT EXISTS "teams_companyId_deletedAt_idx"
  ON "teams"("companyId", "deletedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teams_parentId_fkey'
  ) THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "teams_parentId_fkey"
      FOREIGN KEY ("parentId") REFERENCES "teams"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teams_headId_fkey'
  ) THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "teams_headId_fkey"
      FOREIGN KEY ("headId") REFERENCES "employees"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teams_companyId_fkey'
  ) THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "teams_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
