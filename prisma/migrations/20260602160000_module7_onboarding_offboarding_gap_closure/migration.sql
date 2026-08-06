-- Module 7 onboarding/offboarding gap closure:
-- Adds structured Office Tour, Learning Modules and Meet & Greet entities to the onboarding
-- journey, configurable Exit Interview question templates, and structured Exit Clearance items
-- (asset return / access revocation). All additive and idempotent.

-- 1. Enums --------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OnboardingOfficeTourMode') THEN
    CREATE TYPE "OnboardingOfficeTourMode" AS ENUM ('VIRTUAL', 'PHYSICAL');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OnboardingOfficeTourStatus') THEN
    CREATE TYPE "OnboardingOfficeTourStatus" AS ENUM ('PENDING', 'SCHEDULED', 'COMPLETED', 'WAIVED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OnboardingLearningModuleStatus') THEN
    CREATE TYPE "OnboardingLearningModuleStatus" AS ENUM ('ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'WAIVED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OnboardingMeetGreetMode') THEN
    CREATE TYPE "OnboardingMeetGreetMode" AS ENUM ('VIRTUAL', 'IN_PERSON');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OnboardingMeetGreetStatus') THEN
    CREATE TYPE "OnboardingMeetGreetStatus" AS ENUM ('PLANNED', 'SCHEDULED', 'COMPLETED', 'CANCELLED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ExitClearanceItemType') THEN
    CREATE TYPE "ExitClearanceItemType" AS ENUM ('ASSET_RETURN', 'ACCESS_REVOCATION', 'PENDING_RECOVERY', 'OTHER');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ExitClearanceItemStatus') THEN
    CREATE TYPE "ExitClearanceItemStatus" AS ENUM ('PENDING', 'COMPLETED', 'WAIVED');
  END IF;
END $$;

-- 2. Template config columns + ExitInterview link -----------------------------
ALTER TABLE "onboarding_templates"
  ADD COLUMN IF NOT EXISTS "officeTour" JSONB,
  ADD COLUMN IF NOT EXISTS "learningModules" JSONB,
  ADD COLUMN IF NOT EXISTS "meetGreets" JSONB;

ALTER TABLE "exit_interviews"
  ADD COLUMN IF NOT EXISTS "questionTemplateId" TEXT;

-- 3. Onboarding office tours --------------------------------------------------
CREATE TABLE IF NOT EXISTS "onboarding_office_tours" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "mode" "OnboardingOfficeTourMode" NOT NULL DEFAULT 'PHYSICAL',
  "description" TEXT,
  "location" TEXT,
  "meetingLink" TEXT,
  "scheduledAt" TIMESTAMP(3),
  "status" "OnboardingOfficeTourStatus" NOT NULL DEFAULT 'PENDING',
  "completedAt" TIMESTAMP(3),
  "completedByName" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onboarding_office_tours_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "onboarding_office_tours_onboardingId_status_idx" ON "onboarding_office_tours"("onboardingId", "status");

-- 4. Onboarding learning modules ----------------------------------------------
CREATE TABLE IF NOT EXISTS "onboarding_learning_modules" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "moduleCode" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "provider" TEXT,
  "url" TEXT,
  "durationMinutes" INTEGER,
  "required" BOOLEAN NOT NULL DEFAULT true,
  "dueDate" TIMESTAMP(3),
  "status" "OnboardingLearningModuleStatus" NOT NULL DEFAULT 'ASSIGNED',
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "score" INTEGER,
  "certificateUrl" TEXT,
  "completionMeta" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onboarding_learning_modules_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_learning_modules_onboardingId_moduleCode_key" ON "onboarding_learning_modules"("onboardingId", "moduleCode");
CREATE INDEX IF NOT EXISTS "onboarding_learning_modules_onboardingId_status_idx" ON "onboarding_learning_modules"("onboardingId", "status");

-- 5. Onboarding meet & greets -------------------------------------------------
CREATE TABLE IF NOT EXISTS "onboarding_meet_greets" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "withEmployeeId" TEXT,
  "withName" TEXT,
  "mode" "OnboardingMeetGreetMode" NOT NULL DEFAULT 'IN_PERSON',
  "location" TEXT,
  "meetingLink" TEXT,
  "scheduledAt" TIMESTAMP(3),
  "status" "OnboardingMeetGreetStatus" NOT NULL DEFAULT 'PLANNED',
  "completedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onboarding_meet_greets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "onboarding_meet_greets_onboardingId_status_idx" ON "onboarding_meet_greets"("onboardingId", "status");

-- 6. Exit interview question templates ----------------------------------------
CREATE TABLE IF NOT EXISTS "exit_interview_question_templates" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "questions" JSONB NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "exit_interview_question_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "exit_interview_question_templates_companyId_isActive_idx" ON "exit_interview_question_templates"("companyId", "isActive");

-- 7. Exit clearance items -----------------------------------------------------
CREATE TABLE IF NOT EXISTS "exit_clearance_items" (
  "id" TEXT NOT NULL,
  "clearanceId" TEXT NOT NULL,
  "itemType" "ExitClearanceItemType" NOT NULL DEFAULT 'OTHER',
  "description" TEXT NOT NULL,
  "referenceId" TEXT,
  "status" "ExitClearanceItemStatus" NOT NULL DEFAULT 'PENDING',
  "completedAt" TIMESTAMP(3),
  "completedById" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "exit_clearance_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "exit_clearance_items_clearanceId_status_idx" ON "exit_clearance_items"("clearanceId", "status");

-- 8. Foreign keys -------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'onboarding_office_tours_onboardingId_fkey') THEN
    ALTER TABLE "onboarding_office_tours"
      ADD CONSTRAINT "onboarding_office_tours_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'onboarding_learning_modules_onboardingId_fkey') THEN
    ALTER TABLE "onboarding_learning_modules"
      ADD CONSTRAINT "onboarding_learning_modules_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'onboarding_meet_greets_onboardingId_fkey') THEN
    ALTER TABLE "onboarding_meet_greets"
      ADD CONSTRAINT "onboarding_meet_greets_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exit_clearance_items_clearanceId_fkey') THEN
    ALTER TABLE "exit_clearance_items"
      ADD CONSTRAINT "exit_clearance_items_clearanceId_fkey"
      FOREIGN KEY ("clearanceId") REFERENCES "exit_clearances"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
