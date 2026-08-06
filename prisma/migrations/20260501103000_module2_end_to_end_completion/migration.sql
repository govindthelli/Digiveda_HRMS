-- Module 2 end-to-end completion: structured statutory compliance,
-- grade policy relations, career progression paths, and position approval chains.

ALTER TABLE "companies"
  ADD COLUMN IF NOT EXISTS "pfEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "pfRegistrationNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "pfEstablishmentCode" TEXT,
  ADD COLUMN IF NOT EXISTS "esiEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "esiRegistrationNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "professionalTaxEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "professionalTaxRegistrationNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "professionalTaxState" TEXT;

UPDATE "companies"
SET
  "pfEnabled" = CASE
    WHEN "statutoryCompliance"->>'pfEnabled' IN ('true', 'false')
      THEN ("statutoryCompliance"->>'pfEnabled')::boolean
    ELSE "pfEnabled"
  END,
  "esiEnabled" = CASE
    WHEN "statutoryCompliance"->>'esiEnabled' IN ('true', 'false')
      THEN ("statutoryCompliance"->>'esiEnabled')::boolean
    ELSE "esiEnabled"
  END,
  "professionalTaxEnabled" = CASE
    WHEN "statutoryCompliance"->>'professionalTaxEnabled' IN ('true', 'false')
      THEN ("statutoryCompliance"->>'professionalTaxEnabled')::boolean
    WHEN "statutoryCompliance"->>'ptEnabled' IN ('true', 'false')
      THEN ("statutoryCompliance"->>'ptEnabled')::boolean
    ELSE "professionalTaxEnabled"
  END,
  "pfRegistrationNumber" = COALESCE(
    NULLIF("statutoryCompliance"->>'pfRegistrationNumber', ''),
    "pfRegistrationNumber"
  ),
  "pfEstablishmentCode" = COALESCE(
    NULLIF("statutoryCompliance"->>'pfEstablishmentCode', ''),
    "pfEstablishmentCode"
  ),
  "esiRegistrationNumber" = COALESCE(
    NULLIF("statutoryCompliance"->>'esiRegistrationNumber', ''),
    "esiRegistrationNumber"
  ),
  "professionalTaxRegistrationNumber" = COALESCE(
    NULLIF("statutoryCompliance"->>'professionalTaxRegistrationNumber', ''),
    NULLIF("statutoryCompliance"->>'ptRegistrationNumber', ''),
    "professionalTaxRegistrationNumber"
  ),
  "professionalTaxState" = COALESCE(
    NULLIF("statutoryCompliance"->>'professionalTaxState', ''),
    NULLIF("statutoryCompliance"->>'ptState', ''),
    "professionalTaxState"
  )
WHERE "statutoryCompliance" IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_pf_registration_format_chk') THEN
    ALTER TABLE "companies"
      ADD CONSTRAINT "companies_pf_registration_format_chk"
      CHECK ("pfRegistrationNumber" IS NULL OR "pfRegistrationNumber" ~ '^[A-Z0-9\/-]{4,30}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_pf_establishment_format_chk') THEN
    ALTER TABLE "companies"
      ADD CONSTRAINT "companies_pf_establishment_format_chk"
      CHECK ("pfEstablishmentCode" IS NULL OR "pfEstablishmentCode" ~ '^[A-Z0-9\/-]{4,30}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_esi_registration_format_chk') THEN
    ALTER TABLE "companies"
      ADD CONSTRAINT "companies_esi_registration_format_chk"
      CHECK ("esiRegistrationNumber" IS NULL OR "esiRegistrationNumber" ~ '^[0-9]{17}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_pt_registration_format_chk') THEN
    ALTER TABLE "companies"
      ADD CONSTRAINT "companies_pt_registration_format_chk"
      CHECK ("professionalTaxRegistrationNumber" IS NULL OR "professionalTaxRegistrationNumber" ~ '^[A-Z0-9\/-]{4,30}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_pt_state_format_chk') THEN
    ALTER TABLE "companies"
      ADD CONSTRAINT "companies_pt_state_format_chk"
      CHECK ("professionalTaxState" IS NULL OR "professionalTaxState" ~ '^[A-Z]{2}$');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GradeApprovalArea') THEN
    CREATE TYPE "GradeApprovalArea" AS ENUM (
      'LEAVE_DAYS',
      'EXPENSE_AMOUNT',
      'REIMBURSEMENT_AMOUNT',
      'TRAVEL_AMOUNT',
      'POSITION_BUDGET',
      'CUSTOM'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PositionApprovalStepStatus') THEN
    CREATE TYPE "PositionApprovalStepStatus" AS ENUM (
      'PENDING',
      'APPROVED',
      'REJECTED',
      'SKIPPED'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "grade_leave_entitlements" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "gradeId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "annualQuota" DECIMAL(5,2) NOT NULL,
  "monthlyAccrual" DECIMAL(5,2),
  "carryForwardLimit" DECIMAL(5,2),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grade_leave_entitlements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "grade_leave_entitlements_gradeId_leaveTypeId_key"
  ON "grade_leave_entitlements"("gradeId", "leaveTypeId");
CREATE INDEX IF NOT EXISTS "grade_leave_entitlements_companyId_idx"
  ON "grade_leave_entitlements"("companyId");
CREATE INDEX IF NOT EXISTS "grade_leave_entitlements_gradeId_idx"
  ON "grade_leave_entitlements"("gradeId");
CREATE INDEX IF NOT EXISTS "grade_leave_entitlements_leaveTypeId_idx"
  ON "grade_leave_entitlements"("leaveTypeId");
CREATE INDEX IF NOT EXISTS "grade_leave_entitlements_companyId_gradeId_isActive_idx"
  ON "grade_leave_entitlements"("companyId", "gradeId", "isActive");

CREATE TABLE IF NOT EXISTS "grade_approval_limits" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "gradeId" TEXT NOT NULL,
  "approvalArea" "GradeApprovalArea" NOT NULL,
  "customArea" TEXT,
  "maxAmount" DECIMAL(15,2),
  "maxDays" DECIMAL(5,2),
  "currency" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grade_approval_limits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "grade_approval_limits_gradeId_approvalArea_customArea_key"
  ON "grade_approval_limits"("gradeId", "approvalArea", COALESCE("customArea", ''));
CREATE INDEX IF NOT EXISTS "grade_approval_limits_companyId_idx"
  ON "grade_approval_limits"("companyId");
CREATE INDEX IF NOT EXISTS "grade_approval_limits_gradeId_idx"
  ON "grade_approval_limits"("gradeId");
CREATE INDEX IF NOT EXISTS "grade_approval_limits_approvalArea_idx"
  ON "grade_approval_limits"("approvalArea");
CREATE INDEX IF NOT EXISTS "grade_approval_limits_companyId_gradeId_approvalArea_isActive_idx"
  ON "grade_approval_limits"("companyId", "gradeId", "approvalArea", "isActive");

CREATE TABLE IF NOT EXISTS "grade_benefit_eligibilities" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "gradeId" TEXT NOT NULL,
  "benefitPlanId" TEXT NOT NULL,
  "isDefaultEligible" BOOLEAN NOT NULL DEFAULT true,
  "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
  "effectiveFrom" DATE,
  "effectiveTo" DATE,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grade_benefit_eligibilities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "grade_benefit_eligibilities_gradeId_benefitPlanId_key"
  ON "grade_benefit_eligibilities"("gradeId", "benefitPlanId");
CREATE INDEX IF NOT EXISTS "grade_benefit_eligibilities_companyId_idx"
  ON "grade_benefit_eligibilities"("companyId");
CREATE INDEX IF NOT EXISTS "grade_benefit_eligibilities_gradeId_idx"
  ON "grade_benefit_eligibilities"("gradeId");
CREATE INDEX IF NOT EXISTS "grade_benefit_eligibilities_benefitPlanId_idx"
  ON "grade_benefit_eligibilities"("benefitPlanId");
CREATE INDEX IF NOT EXISTS "grade_benefit_eligibilities_companyId_gradeId_isActive_idx"
  ON "grade_benefit_eligibilities"("companyId", "gradeId", "isActive");

CREATE TABLE IF NOT EXISTS "career_progression_paths" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "fromGradeId" TEXT NOT NULL,
  "toGradeId" TEXT NOT NULL,
  "minTenureMonths" INTEGER,
  "requiredPerformanceRating" DECIMAL(3,2),
  "requiredSkillTags" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "career_progression_paths_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "career_progression_paths_fromGradeId_toGradeId_key"
  ON "career_progression_paths"("fromGradeId", "toGradeId");
CREATE INDEX IF NOT EXISTS "career_progression_paths_companyId_idx"
  ON "career_progression_paths"("companyId");
CREATE INDEX IF NOT EXISTS "career_progression_paths_fromGradeId_idx"
  ON "career_progression_paths"("fromGradeId");
CREATE INDEX IF NOT EXISTS "career_progression_paths_toGradeId_idx"
  ON "career_progression_paths"("toGradeId");
CREATE INDEX IF NOT EXISTS "career_progression_paths_companyId_fromGradeId_isActive_idx"
  ON "career_progression_paths"("companyId", "fromGradeId", "isActive");

CREATE TABLE IF NOT EXISTS "position_approval_steps" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "positionId" TEXT NOT NULL,
  "stepOrder" INTEGER NOT NULL,
  "approverEmployeeId" TEXT,
  "approverRoleCode" TEXT,
  "status" "PositionApprovalStepStatus" NOT NULL DEFAULT 'PENDING',
  "actedByEmployeeId" TEXT,
  "actedAt" TIMESTAMP(3),
  "remarks" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "position_approval_steps_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "position_approval_steps_positionId_stepOrder_key"
  ON "position_approval_steps"("positionId", "stepOrder");
CREATE INDEX IF NOT EXISTS "position_approval_steps_companyId_idx"
  ON "position_approval_steps"("companyId");
CREATE INDEX IF NOT EXISTS "position_approval_steps_positionId_idx"
  ON "position_approval_steps"("positionId");
CREATE INDEX IF NOT EXISTS "position_approval_steps_approverEmployeeId_idx"
  ON "position_approval_steps"("approverEmployeeId");
CREATE INDEX IF NOT EXISTS "position_approval_steps_actedByEmployeeId_idx"
  ON "position_approval_steps"("actedByEmployeeId");
CREATE INDEX IF NOT EXISTS "position_approval_steps_status_idx"
  ON "position_approval_steps"("status");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_leave_entitlements_companyId_fkey') THEN
    ALTER TABLE "grade_leave_entitlements"
      ADD CONSTRAINT "grade_leave_entitlements_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_leave_entitlements_gradeId_fkey') THEN
    ALTER TABLE "grade_leave_entitlements"
      ADD CONSTRAINT "grade_leave_entitlements_gradeId_fkey"
      FOREIGN KEY ("gradeId") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_leave_entitlements_leaveTypeId_fkey') THEN
    ALTER TABLE "grade_leave_entitlements"
      ADD CONSTRAINT "grade_leave_entitlements_leaveTypeId_fkey"
      FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_approval_limits_companyId_fkey') THEN
    ALTER TABLE "grade_approval_limits"
      ADD CONSTRAINT "grade_approval_limits_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_approval_limits_gradeId_fkey') THEN
    ALTER TABLE "grade_approval_limits"
      ADD CONSTRAINT "grade_approval_limits_gradeId_fkey"
      FOREIGN KEY ("gradeId") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_benefit_eligibilities_companyId_fkey') THEN
    ALTER TABLE "grade_benefit_eligibilities"
      ADD CONSTRAINT "grade_benefit_eligibilities_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_benefit_eligibilities_gradeId_fkey') THEN
    ALTER TABLE "grade_benefit_eligibilities"
      ADD CONSTRAINT "grade_benefit_eligibilities_gradeId_fkey"
      FOREIGN KEY ("gradeId") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grade_benefit_eligibilities_benefitPlanId_fkey') THEN
    ALTER TABLE "grade_benefit_eligibilities"
      ADD CONSTRAINT "grade_benefit_eligibilities_benefitPlanId_fkey"
      FOREIGN KEY ("benefitPlanId") REFERENCES "benefit_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'career_progression_paths_companyId_fkey') THEN
    ALTER TABLE "career_progression_paths"
      ADD CONSTRAINT "career_progression_paths_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'career_progression_paths_fromGradeId_fkey') THEN
    ALTER TABLE "career_progression_paths"
      ADD CONSTRAINT "career_progression_paths_fromGradeId_fkey"
      FOREIGN KEY ("fromGradeId") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'career_progression_paths_toGradeId_fkey') THEN
    ALTER TABLE "career_progression_paths"
      ADD CONSTRAINT "career_progression_paths_toGradeId_fkey"
      FOREIGN KEY ("toGradeId") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'position_approval_steps_companyId_fkey') THEN
    ALTER TABLE "position_approval_steps"
      ADD CONSTRAINT "position_approval_steps_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'position_approval_steps_positionId_fkey') THEN
    ALTER TABLE "position_approval_steps"
      ADD CONSTRAINT "position_approval_steps_positionId_fkey"
      FOREIGN KEY ("positionId") REFERENCES "positions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'position_approval_steps_approverEmployeeId_fkey') THEN
    ALTER TABLE "position_approval_steps"
      ADD CONSTRAINT "position_approval_steps_approverEmployeeId_fkey"
      FOREIGN KEY ("approverEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'position_approval_steps_actedByEmployeeId_fkey') THEN
    ALTER TABLE "position_approval_steps"
      ADD CONSTRAINT "position_approval_steps_actedByEmployeeId_fkey"
      FOREIGN KEY ("actedByEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
