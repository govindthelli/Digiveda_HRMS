-- ============================================================
-- MODULE 2: ORGANIZATION MANAGEMENT COMPLETION
-- Adds:
-- - Company setup preferences (working days, language, time format, statutory settings)
-- - Organization unit hierarchy for all unit types
-- - Position management and history
-- - Org chart scenario planning
-- - Grade/band policy mappings and grade change workflow
-- ============================================================

-- Company setup enhancements
ALTER TABLE "companies"
  ADD COLUMN IF NOT EXISTS "timeFormat" TEXT NOT NULL DEFAULT '24_HOUR',
  ADD COLUMN IF NOT EXISTS "language" TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS "workingDays" JSONB,
  ADD COLUMN IF NOT EXISTS "statutoryCompliance" JSONB;

-- Grade & band enhancements
ALTER TABLE "grades"
  ADD COLUMN IF NOT EXISTS "salaryBands" JSONB,
  ADD COLUMN IF NOT EXISTS "benefitsMapping" JSONB,
  ADD COLUMN IF NOT EXISTS "leaveEntitlements" JSONB,
  ADD COLUMN IF NOT EXISTS "approvalLimits" JSONB,
  ADD COLUMN IF NOT EXISTS "careerProgressionPaths" JSONB;

-- Create enums safely
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrganizationUnitType') THEN
    CREATE TYPE "OrganizationUnitType" AS ENUM (
      'DEPARTMENT',
      'DIVISION',
      'BUSINESS_UNIT',
      'COST_CENTER',
      'PROFIT_CENTER',
      'TEAM',
      'PROJECT',
      'LOCATION',
      'LEGAL_ENTITY'
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PositionStatus') THEN
    CREATE TYPE "PositionStatus" AS ENUM ('DRAFT', 'OPEN', 'FILLED', 'FROZEN', 'CLOSED');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PositionWorkflowStatus') THEN
    CREATE TYPE "PositionWorkflowStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GradeChangeRequestStatus') THEN
    CREATE TYPE "GradeChangeRequestStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');
  END IF;
END $$;

-- Organization units
CREATE TABLE IF NOT EXISTS "organization_units" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "unitType" "OrganizationUnitType" NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "parentId" TEXT,
  "headEmployeeId" TEXT,
  "budgetAmount" DECIMAL(15,2),
  "headcountLimit" INTEGER,
  "effectiveFrom" TIMESTAMP(3),
  "effectiveTo" TIMESTAMP(3),
  "customAttributes" JSONB,
  "referenceId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "organization_units_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_units_companyId_unitType_code_key" ON "organization_units"("companyId", "unitType", "code");
CREATE INDEX IF NOT EXISTS "organization_units_companyId_idx" ON "organization_units"("companyId");
CREATE INDEX IF NOT EXISTS "organization_units_unitType_idx" ON "organization_units"("unitType");
CREATE INDEX IF NOT EXISTS "organization_units_parentId_idx" ON "organization_units"("parentId");
CREATE INDEX IF NOT EXISTS "organization_units_headEmployeeId_idx" ON "organization_units"("headEmployeeId");
CREATE INDEX IF NOT EXISTS "organization_units_isActive_idx" ON "organization_units"("isActive");
CREATE INDEX IF NOT EXISTS "organization_units_companyId_unitType_isActive_idx" ON "organization_units"("companyId", "unitType", "isActive");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'organization_units_parentId_fkey'
  ) THEN
    ALTER TABLE "organization_units"
      ADD CONSTRAINT "organization_units_parentId_fkey"
      FOREIGN KEY ("parentId") REFERENCES "organization_units"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Positions
CREATE TABLE IF NOT EXISTS "positions" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "departmentId" TEXT,
  "locationId" TEXT,
  "gradeId" TEXT,
  "designationId" TEXT,
  "reportsToPositionId" TEXT,
  "currentEmployeeId" TEXT,
  "headcount" INTEGER NOT NULL DEFAULT 1,
  "filledCount" INTEGER NOT NULL DEFAULT 0,
  "budgetMin" DECIMAL(15,2),
  "budgetMax" DECIMAL(15,2),
  "status" "PositionStatus" NOT NULL DEFAULT 'DRAFT',
  "workflowStatus" "PositionWorkflowStatus" NOT NULL DEFAULT 'DRAFT',
  "workflowRemarks" TEXT,
  "requisitionId" TEXT,
  "createdByEmployeeId" TEXT,
  "approvedByEmployeeId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "effectiveFrom" TIMESTAMP(3),
  "effectiveTo" TIMESTAMP(3),
  "customAttributes" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "positions_companyId_code_key" ON "positions"("companyId", "code");
CREATE INDEX IF NOT EXISTS "positions_companyId_idx" ON "positions"("companyId");
CREATE INDEX IF NOT EXISTS "positions_status_idx" ON "positions"("status");
CREATE INDEX IF NOT EXISTS "positions_workflowStatus_idx" ON "positions"("workflowStatus");
CREATE INDEX IF NOT EXISTS "positions_departmentId_idx" ON "positions"("departmentId");
CREATE INDEX IF NOT EXISTS "positions_locationId_idx" ON "positions"("locationId");
CREATE INDEX IF NOT EXISTS "positions_gradeId_idx" ON "positions"("gradeId");
CREATE INDEX IF NOT EXISTS "positions_designationId_idx" ON "positions"("designationId");
CREATE INDEX IF NOT EXISTS "positions_currentEmployeeId_idx" ON "positions"("currentEmployeeId");
CREATE INDEX IF NOT EXISTS "positions_reportsToPositionId_idx" ON "positions"("reportsToPositionId");
CREATE INDEX IF NOT EXISTS "positions_isActive_idx" ON "positions"("isActive");
CREATE INDEX IF NOT EXISTS "positions_companyId_status_isActive_idx" ON "positions"("companyId", "status", "isActive");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'positions_reportsToPositionId_fkey'
  ) THEN
    ALTER TABLE "positions"
      ADD CONSTRAINT "positions_reportsToPositionId_fkey"
      FOREIGN KEY ("reportsToPositionId") REFERENCES "positions"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Position history
CREATE TABLE IF NOT EXISTS "position_history" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "positionId" TEXT NOT NULL,
  "actorEmployeeId" TEXT,
  "action" TEXT NOT NULL,
  "fromState" JSONB,
  "toState" JSONB,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "position_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "position_history_companyId_idx" ON "position_history"("companyId");
CREATE INDEX IF NOT EXISTS "position_history_positionId_idx" ON "position_history"("positionId");
CREATE INDEX IF NOT EXISTS "position_history_actorEmployeeId_idx" ON "position_history"("actorEmployeeId");
CREATE INDEX IF NOT EXISTS "position_history_action_idx" ON "position_history"("action");
CREATE INDEX IF NOT EXISTS "position_history_createdAt_idx" ON "position_history"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'position_history_positionId_fkey'
  ) THEN
    ALTER TABLE "position_history"
      ADD CONSTRAINT "position_history_positionId_fkey"
      FOREIGN KEY ("positionId") REFERENCES "positions"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Org chart scenarios
CREATE TABLE IF NOT EXISTS "org_chart_scenarios" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "changes" JSONB NOT NULL,
  "createdByEmployeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "org_chart_scenarios_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "org_chart_scenarios_companyId_idx" ON "org_chart_scenarios"("companyId");
CREATE INDEX IF NOT EXISTS "org_chart_scenarios_createdByEmployeeId_idx" ON "org_chart_scenarios"("createdByEmployeeId");

-- Grade change workflow
CREATE TABLE IF NOT EXISTS "grade_change_requests" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "currentGradeId" TEXT,
  "requestedGradeId" TEXT NOT NULL,
  "reason" TEXT,
  "effectiveDate" TIMESTAMP(3),
  "status" "GradeChangeRequestStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "requestedByEmployeeId" TEXT,
  "reviewedByEmployeeId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "grade_change_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "grade_change_requests_companyId_idx" ON "grade_change_requests"("companyId");
CREATE INDEX IF NOT EXISTS "grade_change_requests_employeeId_idx" ON "grade_change_requests"("employeeId");
CREATE INDEX IF NOT EXISTS "grade_change_requests_currentGradeId_idx" ON "grade_change_requests"("currentGradeId");
CREATE INDEX IF NOT EXISTS "grade_change_requests_requestedGradeId_idx" ON "grade_change_requests"("requestedGradeId");
CREATE INDEX IF NOT EXISTS "grade_change_requests_status_idx" ON "grade_change_requests"("status");
