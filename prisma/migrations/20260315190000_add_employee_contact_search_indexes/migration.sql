ALTER TABLE "employees"
ADD COLUMN "workEmailSearchHash" TEXT,
ADD COLUMN "workEmailSearchTokens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "personalEmailSearchHash" TEXT,
ADD COLUMN "personalEmailSearchTokens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "mobilePersonalSearchHash" TEXT,
ADD COLUMN "mobilePersonalSearchTokens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "mobileWorkSearchHash" TEXT,
ADD COLUMN "mobileWorkSearchTokens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "employees_companyId_workEmailSearchHash_idx"
  ON "employees" ("companyId", "workEmailSearchHash");

CREATE INDEX "employees_companyId_personalEmailSearchHash_idx"
  ON "employees" ("companyId", "personalEmailSearchHash");

CREATE INDEX "employees_companyId_mobileWorkSearchHash_idx"
  ON "employees" ("companyId", "mobileWorkSearchHash");

CREATE INDEX "employees_companyId_mobilePersonalSearchHash_idx"
  ON "employees" ("companyId", "mobilePersonalSearchHash");

CREATE INDEX "employees_workEmailSearchTokens_gin_idx"
  ON "employees" USING GIN ("workEmailSearchTokens");

CREATE INDEX "employees_personalEmailSearchTokens_gin_idx"
  ON "employees" USING GIN ("personalEmailSearchTokens");

CREATE INDEX "employees_mobileWorkSearchTokens_gin_idx"
  ON "employees" USING GIN ("mobileWorkSearchTokens");

CREATE INDEX "employees_mobilePersonalSearchTokens_gin_idx"
  ON "employees" USING GIN ("mobilePersonalSearchTokens");
