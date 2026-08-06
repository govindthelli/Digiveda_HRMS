-- Module 19: Succession Planning & Career Pathing completion

-- 1) Replace SuccessionReadiness enum with required readiness buckets.
CREATE TYPE "SuccessionReadiness_new" AS ENUM ('READY_NOW', 'READY_1_2_YEARS', 'READY_3_PLUS_YEARS');

ALTER TABLE "succession_plans"
  ADD COLUMN "readiness_new" "SuccessionReadiness_new";

UPDATE "succession_plans"
SET "readiness_new" = CASE "readiness"::text
  WHEN 'READY_0_3_MONTHS' THEN 'READY_NOW'::"SuccessionReadiness_new"
  WHEN 'READY_3_6_MONTHS' THEN 'READY_NOW'::"SuccessionReadiness_new"
  WHEN 'READY_6_12_MONTHS' THEN 'READY_1_2_YEARS'::"SuccessionReadiness_new"
  WHEN 'READY_12_PLUS_MONTHS' THEN 'READY_3_PLUS_YEARS'::"SuccessionReadiness_new"
  ELSE 'READY_1_2_YEARS'::"SuccessionReadiness_new"
END;

ALTER TABLE "succession_plans"
  ALTER COLUMN "readiness_new" SET NOT NULL,
  ALTER COLUMN "readiness_new" SET DEFAULT 'READY_1_2_YEARS';

ALTER TABLE "succession_plans"
  DROP COLUMN "readiness";

ALTER TABLE "succession_plans"
  RENAME COLUMN "readiness_new" TO "readiness";

DROP TYPE "SuccessionReadiness";
ALTER TYPE "SuccessionReadiness_new" RENAME TO "SuccessionReadiness";

-- 2) Extend succession_plans for critical position and impact assessment.
ALTER TABLE "succession_plans"
  ADD COLUMN "impactScore" INTEGER,
  ADD COLUMN "impactAssessment" TEXT,
  ADD COLUMN "isCritical" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "succession_plans_isCritical_idx" ON "succession_plans"("isCritical");
CREATE INDEX IF NOT EXISTS "succession_plans_readiness_idx" ON "succession_plans"("readiness");
CREATE INDEX IF NOT EXISTS "succession_plans_riskLevel_idx" ON "succession_plans"("riskLevel");

-- 3) Extend career_path_plans for framework references and gap/development analysis.
ALTER TABLE "career_path_plans"
  ADD COLUMN "jobFamilyId" TEXT,
  ADD COLUMN "trackId" TEXT,
  ADD COLUMN "targetLevelId" TEXT,
  ADD COLUMN "gapAnalysis" JSONB,
  ADD COLUMN "developmentSuggestions" JSONB,
  ADD COLUMN "pathRecommendations" JSONB;

CREATE INDEX IF NOT EXISTS "career_path_plans_jobFamilyId_idx" ON "career_path_plans"("jobFamilyId");
CREATE INDEX IF NOT EXISTS "career_path_plans_trackId_idx" ON "career_path_plans"("trackId");
CREATE INDEX IF NOT EXISTS "career_path_plans_targetLevelId_idx" ON "career_path_plans"("targetLevelId");

-- 4) Successor nominations for mapping, readiness, development plan, and gap analysis.
CREATE TABLE IF NOT EXISTS "succession_nominations" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "successionPlanId" TEXT NOT NULL,
  "successorEmployeeId" TEXT NOT NULL,
  "readiness" "SuccessionReadiness" NOT NULL DEFAULT 'READY_1_2_YEARS',
  "readinessScore" INTEGER,
  "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  "developmentPlan" JSONB,
  "gapAnalysis" JSONB,
  "nominationNotes" TEXT,
  "nominatedByEmployeeId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "succession_nominations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "succession_nominations_successionPlanId_successorEmployeeId_key"
  ON "succession_nominations"("successionPlanId", "successorEmployeeId");
CREATE INDEX IF NOT EXISTS "succession_nominations_companyId_idx" ON "succession_nominations"("companyId");
CREATE INDEX IF NOT EXISTS "succession_nominations_successionPlanId_idx" ON "succession_nominations"("successionPlanId");
CREATE INDEX IF NOT EXISTS "succession_nominations_successorEmployeeId_idx" ON "succession_nominations"("successorEmployeeId");
CREATE INDEX IF NOT EXISTS "succession_nominations_readiness_idx" ON "succession_nominations"("readiness");
CREATE INDEX IF NOT EXISTS "succession_nominations_isActive_idx" ON "succession_nominations"("isActive");

ALTER TABLE "succession_nominations"
  ADD CONSTRAINT "succession_nominations_successionPlanId_fkey"
  FOREIGN KEY ("successionPlanId") REFERENCES "succession_plans"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- 5) Career framework: job families, tracks, levels, and per-level skill requirements.
CREATE TABLE IF NOT EXISTS "career_job_families" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdByEmployeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "career_job_families_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "career_job_families_companyId_name_key"
  ON "career_job_families"("companyId", "name");
CREATE INDEX IF NOT EXISTS "career_job_families_companyId_idx" ON "career_job_families"("companyId");
CREATE INDEX IF NOT EXISTS "career_job_families_isActive_idx" ON "career_job_families"("isActive");

CREATE TABLE IF NOT EXISTS "career_track_definitions" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "jobFamilyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdByEmployeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "career_track_definitions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "career_track_definitions_jobFamilyId_name_key"
  ON "career_track_definitions"("jobFamilyId", "name");
CREATE INDEX IF NOT EXISTS "career_track_definitions_companyId_idx" ON "career_track_definitions"("companyId");
CREATE INDEX IF NOT EXISTS "career_track_definitions_jobFamilyId_idx" ON "career_track_definitions"("jobFamilyId");
CREATE INDEX IF NOT EXISTS "career_track_definitions_isActive_idx" ON "career_track_definitions"("isActive");

ALTER TABLE "career_track_definitions"
  ADD CONSTRAINT "career_track_definitions_jobFamilyId_fkey"
  FOREIGN KEY ("jobFamilyId") REFERENCES "career_job_families"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "career_level_definitions" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "trackId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "levelOrder" INTEGER NOT NULL,
  "description" TEXT,
  "isTerminal" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdByEmployeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "career_level_definitions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "career_level_definitions_trackId_code_key"
  ON "career_level_definitions"("trackId", "code");
CREATE UNIQUE INDEX IF NOT EXISTS "career_level_definitions_trackId_levelOrder_key"
  ON "career_level_definitions"("trackId", "levelOrder");
CREATE INDEX IF NOT EXISTS "career_level_definitions_companyId_idx" ON "career_level_definitions"("companyId");
CREATE INDEX IF NOT EXISTS "career_level_definitions_trackId_idx" ON "career_level_definitions"("trackId");
CREATE INDEX IF NOT EXISTS "career_level_definitions_isActive_idx" ON "career_level_definitions"("isActive");

ALTER TABLE "career_level_definitions"
  ADD CONSTRAINT "career_level_definitions_trackId_fkey"
  FOREIGN KEY ("trackId") REFERENCES "career_track_definitions"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "career_level_skill_requirements" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "levelId" TEXT NOT NULL,
  "skillId" TEXT,
  "skillName" TEXT NOT NULL,
  "requiredProficiency" "SkillProficiency",
  "isMandatory" BOOLEAN NOT NULL DEFAULT true,
  "weight" INTEGER,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "career_level_skill_requirements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "career_level_skill_requirements_companyId_idx"
  ON "career_level_skill_requirements"("companyId");
CREATE INDEX IF NOT EXISTS "career_level_skill_requirements_levelId_idx"
  ON "career_level_skill_requirements"("levelId");
CREATE INDEX IF NOT EXISTS "career_level_skill_requirements_skillId_idx"
  ON "career_level_skill_requirements"("skillId");
CREATE INDEX IF NOT EXISTS "career_level_skill_requirements_isMandatory_idx"
  ON "career_level_skill_requirements"("isMandatory");

ALTER TABLE "career_level_skill_requirements"
  ADD CONSTRAINT "career_level_skill_requirements_levelId_fkey"
  FOREIGN KEY ("levelId") REFERENCES "career_level_definitions"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "career_level_skill_requirements"
  ADD CONSTRAINT "career_level_skill_requirements_skillId_fkey"
  FOREIGN KEY ("skillId") REFERENCES "skills"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 6) Employee career interests for exploration and recommendation inputs.
CREATE TABLE IF NOT EXISTS "employee_career_interests" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "jobFamilyId" TEXT,
  "trackId" TEXT,
  "targetLevelId" TEXT,
  "preferredRoles" JSONB,
  "interestAreas" JSONB,
  "notes" TEXT,
  "priority" INTEGER NOT NULL DEFAULT 1,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "employee_career_interests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "employee_career_interests_companyId_idx" ON "employee_career_interests"("companyId");
CREATE INDEX IF NOT EXISTS "employee_career_interests_employeeId_idx" ON "employee_career_interests"("employeeId");
CREATE INDEX IF NOT EXISTS "employee_career_interests_jobFamilyId_idx" ON "employee_career_interests"("jobFamilyId");
CREATE INDEX IF NOT EXISTS "employee_career_interests_trackId_idx" ON "employee_career_interests"("trackId");
CREATE INDEX IF NOT EXISTS "employee_career_interests_targetLevelId_idx" ON "employee_career_interests"("targetLevelId");
CREATE INDEX IF NOT EXISTS "employee_career_interests_isActive_idx" ON "employee_career_interests"("isActive");

ALTER TABLE "employee_career_interests"
  ADD CONSTRAINT "employee_career_interests_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "employee_career_interests"
  ADD CONSTRAINT "employee_career_interests_jobFamilyId_fkey"
  FOREIGN KEY ("jobFamilyId") REFERENCES "career_job_families"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_career_interests"
  ADD CONSTRAINT "employee_career_interests_trackId_fkey"
  FOREIGN KEY ("trackId") REFERENCES "career_track_definitions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_career_interests"
  ADD CONSTRAINT "employee_career_interests_targetLevelId_fkey"
  FOREIGN KEY ("targetLevelId") REFERENCES "career_level_definitions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
