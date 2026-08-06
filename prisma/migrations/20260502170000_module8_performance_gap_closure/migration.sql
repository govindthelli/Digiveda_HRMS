-- Module 8 performance management gap closure:
-- first-class templates, attachments, mid-cycle revisions, 360 linkage/gap analysis,
-- PIP mid-review/escalation, and talent calibration/exit planning workflows.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GoalRevisionStatus') THEN
    CREATE TYPE "GoalRevisionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'APPLIED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OneOnOneTalkingPointSource') THEN
    CREATE TYPE "OneOnOneTalkingPointSource" AS ENUM ('MANUAL', 'TEMPLATE', 'FEEDBACK', 'GOAL');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ReviewEvidenceStage') THEN
    CREATE TYPE "ReviewEvidenceStage" AS ENUM ('SELF_ASSESSMENT', 'MANAGER_ASSESSMENT', 'PEER_REVIEW', 'SKIP_LEVEL_REVIEW', 'CALIBRATION', 'FINAL');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PIPMidReviewStatus') THEN
    CREATE TYPE "PIPMidReviewStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'ESCALATED', 'WAIVED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PIPEscalationStatus') THEN
    CREATE TYPE "PIPEscalationStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TalentCalibrationStatus') THEN
    CREATE TYPE "TalentCalibrationStatus" AS ENUM ('DRAFT', 'LOCKED', 'UNLOCKED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TalentExitPlanStatus') THEN
    CREATE TYPE "TalentExitPlanStatus" AS ENUM ('DRAFT', 'IN_PROGRESS', 'APPROVED', 'CANCELLED', 'COMPLETED');
  END IF;
END $$;

ALTER TABLE "one_on_one_meetings" ADD COLUMN IF NOT EXISTS "agendaTemplateId" TEXT;
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "reviewFormTemplateId" TEXT;
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "threeSixtyCycleId" TEXT;
ALTER TABLE "360_feedback_responses" ADD COLUMN IF NOT EXISTS "competencyCode" TEXT;
ALTER TABLE "talent_matrix_entries" ADD COLUMN IF NOT EXISTS "calibrationSessionId" TEXT;

CREATE TABLE IF NOT EXISTS "goal_revisions" (
  "id" TEXT NOT NULL,
  "goalId" TEXT NOT NULL,
  "requestedById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reason" TEXT NOT NULL,
  "previousValues" JSONB NOT NULL,
  "proposedValues" JSONB NOT NULL,
  "status" "GoalRevisionStatus" NOT NULL DEFAULT 'PENDING',
  "decisionNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "goal_revisions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "feedback_tags" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "feedback_tags_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "feedback_attachments" (
  "id" TEXT NOT NULL,
  "feedbackId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileUrl" TEXT NOT NULL,
  "fileType" TEXT,
  "fileSize" INTEGER,
  "uploadedById" TEXT NOT NULL,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "feedback_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "one_on_one_agenda_templates" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "sections" JSONB NOT NULL,
  "talkingPoints" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "one_on_one_agenda_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "one_on_one_talking_points" (
  "id" TEXT NOT NULL,
  "meetingId" TEXT NOT NULL,
  "sourceType" "OneOnOneTalkingPointSource" NOT NULL DEFAULT 'MANUAL',
  "title" TEXT NOT NULL,
  "details" TEXT,
  "feedbackId" TEXT,
  "goalId" TEXT,
  "isDiscussed" BOOLEAN NOT NULL DEFAULT false,
  "discussedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "one_on_one_talking_points_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "one_on_one_feedback_discussions" (
  "id" TEXT NOT NULL,
  "meetingId" TEXT NOT NULL,
  "feedbackId" TEXT NOT NULL,
  "notes" TEXT,
  "discussedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "one_on_one_feedback_discussions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "review_form_templates" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "sections" JSONB NOT NULL,
  "ratingScale" JSONB,
  "competencies" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "review_form_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "review_evidence_attachments" (
  "id" TEXT NOT NULL,
  "reviewId" TEXT NOT NULL,
  "stage" "ReviewEvidenceStage" NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileUrl" TEXT NOT NULL,
  "fileType" TEXT,
  "fileSize" INTEGER,
  "uploadedById" TEXT NOT NULL,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "review_evidence_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "360_question_bank_items" (
  "id" TEXT NOT NULL,
  "questionText" TEXT NOT NULL,
  "competencyCode" TEXT NOT NULL,
  "competencyName" TEXT,
  "category" TEXT,
  "scale" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "360_question_bank_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "360_gap_analyses" (
  "id" TEXT NOT NULL,
  "cycleId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "generatedById" TEXT,
  "overallAverage" DOUBLE PRECISION,
  "minResponses" INTEGER NOT NULL,
  "competencyGaps" JSONB NOT NULL,
  "summary" JSONB,
  "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "360_gap_analyses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "pip_mid_reviews" (
  "id" TEXT NOT NULL,
  "pipId" TEXT NOT NULL,
  "reviewDate" TIMESTAMP(3) NOT NULL,
  "conductedById" TEXT,
  "status" "PIPMidReviewStatus" NOT NULL DEFAULT 'SCHEDULED',
  "progressSummary" TEXT,
  "decision" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pip_mid_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "pip_escalations" (
  "id" TEXT NOT NULL,
  "pipId" TEXT NOT NULL,
  "escalatedById" TEXT NOT NULL,
  "escalatedToHrId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "PIPEscalationStatus" NOT NULL DEFAULT 'OPEN',
  "acknowledgedAt" TIMESTAMP(3),
  "resolvedAt" TIMESTAMP(3),
  "resolutionNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pip_escalations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "talent_calibration_sessions" (
  "id" TEXT NOT NULL,
  "assessmentYear" INTEGER NOT NULL,
  "assessmentQuarter" INTEGER,
  "reviewCycleId" TEXT,
  "status" "TalentCalibrationStatus" NOT NULL DEFAULT 'DRAFT',
  "lockedById" TEXT,
  "lockedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "talent_calibration_sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "talent_exit_plans" (
  "id" TEXT NOT NULL,
  "talentMatrixEntryId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "initiatedById" TEXT NOT NULL,
  "status" "TalentExitPlanStatus" NOT NULL DEFAULT 'DRAFT',
  "reason" TEXT NOT NULL,
  "actions" JSONB NOT NULL,
  "targetExitDate" TIMESTAMP(3),
  "retentionAttempted" BOOLEAN NOT NULL DEFAULT false,
  "approvedById" TEXT,
  "approvedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "talent_exit_plans_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "feedback_tags_name_key" ON "feedback_tags"("name");
CREATE INDEX IF NOT EXISTS "goals_alignedCompanyGoalId_idx" ON "goals"("alignedCompanyGoalId");
CREATE INDEX IF NOT EXISTS "goal_revisions_goalId_idx" ON "goal_revisions"("goalId");
CREATE INDEX IF NOT EXISTS "goal_revisions_status_idx" ON "goal_revisions"("status");
CREATE INDEX IF NOT EXISTS "feedback_attachments_feedbackId_idx" ON "feedback_attachments"("feedbackId");
CREATE INDEX IF NOT EXISTS "one_on_one_meetings_agendaTemplateId_idx" ON "one_on_one_meetings"("agendaTemplateId");
CREATE INDEX IF NOT EXISTS "one_on_one_agenda_templates_isActive_idx" ON "one_on_one_agenda_templates"("isActive");
CREATE INDEX IF NOT EXISTS "one_on_one_talking_points_meetingId_idx" ON "one_on_one_talking_points"("meetingId");
CREATE INDEX IF NOT EXISTS "one_on_one_talking_points_feedbackId_idx" ON "one_on_one_talking_points"("feedbackId");
CREATE UNIQUE INDEX IF NOT EXISTS "one_on_one_feedback_discussions_meetingId_feedbackId_key" ON "one_on_one_feedback_discussions"("meetingId", "feedbackId");
CREATE INDEX IF NOT EXISTS "one_on_one_feedback_discussions_feedbackId_idx" ON "one_on_one_feedback_discussions"("feedbackId");
CREATE INDEX IF NOT EXISTS "review_form_templates_isActive_idx" ON "review_form_templates"("isActive");
CREATE INDEX IF NOT EXISTS "review_cycles_reviewFormTemplateId_idx" ON "review_cycles"("reviewFormTemplateId");
CREATE INDEX IF NOT EXISTS "review_cycles_threeSixtyCycleId_idx" ON "review_cycles"("threeSixtyCycleId");
CREATE INDEX IF NOT EXISTS "review_evidence_attachments_reviewId_idx" ON "review_evidence_attachments"("reviewId");
CREATE INDEX IF NOT EXISTS "review_evidence_attachments_stage_idx" ON "review_evidence_attachments"("stage");
CREATE INDEX IF NOT EXISTS "360_question_bank_items_competencyCode_idx" ON "360_question_bank_items"("competencyCode");
CREATE INDEX IF NOT EXISTS "360_question_bank_items_isActive_idx" ON "360_question_bank_items"("isActive");
CREATE UNIQUE INDEX IF NOT EXISTS "360_gap_analyses_cycleId_employeeId_key" ON "360_gap_analyses"("cycleId", "employeeId");
CREATE INDEX IF NOT EXISTS "360_gap_analyses_employeeId_idx" ON "360_gap_analyses"("employeeId");
CREATE INDEX IF NOT EXISTS "pips_reviewId_idx" ON "pips"("reviewId");
CREATE INDEX IF NOT EXISTS "pip_mid_reviews_pipId_idx" ON "pip_mid_reviews"("pipId");
CREATE INDEX IF NOT EXISTS "pip_mid_reviews_status_idx" ON "pip_mid_reviews"("status");
CREATE INDEX IF NOT EXISTS "pip_escalations_pipId_idx" ON "pip_escalations"("pipId");
CREATE INDEX IF NOT EXISTS "pip_escalations_escalatedToHrId_idx" ON "pip_escalations"("escalatedToHrId");
CREATE INDEX IF NOT EXISTS "pip_escalations_status_idx" ON "pip_escalations"("status");
CREATE INDEX IF NOT EXISTS "talent_matrix_entries_calibrationSessionId_idx" ON "talent_matrix_entries"("calibrationSessionId");
CREATE INDEX IF NOT EXISTS "talent_calibration_sessions_assessmentYear_assessmentQuarter_idx" ON "talent_calibration_sessions"("assessmentYear", "assessmentQuarter");
CREATE INDEX IF NOT EXISTS "talent_calibration_sessions_reviewCycleId_idx" ON "talent_calibration_sessions"("reviewCycleId");
CREATE INDEX IF NOT EXISTS "talent_calibration_sessions_status_idx" ON "talent_calibration_sessions"("status");
CREATE INDEX IF NOT EXISTS "talent_exit_plans_employeeId_idx" ON "talent_exit_plans"("employeeId");
CREATE INDEX IF NOT EXISTS "talent_exit_plans_status_idx" ON "talent_exit_plans"("status");

UPDATE "goals" g
SET "alignedCompanyGoalId" = NULL
WHERE "alignedCompanyGoalId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "goals" company_goal
    WHERE company_goal."id" = g."alignedCompanyGoalId"
  );

UPDATE "pips" p
SET "reviewId" = NULL
WHERE "reviewId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "performance_reviews" r
    WHERE r."id" = p."reviewId"
  );

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'goals_alignedCompanyGoalId_fkey') THEN
    ALTER TABLE "goals" ADD CONSTRAINT "goals_alignedCompanyGoalId_fkey"
      FOREIGN KEY ("alignedCompanyGoalId") REFERENCES "goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'goal_revisions_goalId_fkey') THEN
    ALTER TABLE "goal_revisions" ADD CONSTRAINT "goal_revisions_goalId_fkey"
      FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'feedback_attachments_feedbackId_fkey') THEN
    ALTER TABLE "feedback_attachments" ADD CONSTRAINT "feedback_attachments_feedbackId_fkey"
      FOREIGN KEY ("feedbackId") REFERENCES "feedback"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'one_on_one_meetings_agendaTemplateId_fkey') THEN
    ALTER TABLE "one_on_one_meetings" ADD CONSTRAINT "one_on_one_meetings_agendaTemplateId_fkey"
      FOREIGN KEY ("agendaTemplateId") REFERENCES "one_on_one_agenda_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'one_on_one_talking_points_meetingId_fkey') THEN
    ALTER TABLE "one_on_one_talking_points" ADD CONSTRAINT "one_on_one_talking_points_meetingId_fkey"
      FOREIGN KEY ("meetingId") REFERENCES "one_on_one_meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'one_on_one_feedback_discussions_meetingId_fkey') THEN
    ALTER TABLE "one_on_one_feedback_discussions" ADD CONSTRAINT "one_on_one_feedback_discussions_meetingId_fkey"
      FOREIGN KEY ("meetingId") REFERENCES "one_on_one_meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'one_on_one_feedback_discussions_feedbackId_fkey') THEN
    ALTER TABLE "one_on_one_feedback_discussions" ADD CONSTRAINT "one_on_one_feedback_discussions_feedbackId_fkey"
      FOREIGN KEY ("feedbackId") REFERENCES "feedback"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'review_cycles_reviewFormTemplateId_fkey') THEN
    ALTER TABLE "review_cycles" ADD CONSTRAINT "review_cycles_reviewFormTemplateId_fkey"
      FOREIGN KEY ("reviewFormTemplateId") REFERENCES "review_form_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'review_cycles_threeSixtyCycleId_fkey') THEN
    ALTER TABLE "review_cycles" ADD CONSTRAINT "review_cycles_threeSixtyCycleId_fkey"
      FOREIGN KEY ("threeSixtyCycleId") REFERENCES "360_feedback_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'review_evidence_attachments_reviewId_fkey') THEN
    ALTER TABLE "review_evidence_attachments" ADD CONSTRAINT "review_evidence_attachments_reviewId_fkey"
      FOREIGN KEY ("reviewId") REFERENCES "performance_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '360_gap_analyses_cycleId_fkey') THEN
    ALTER TABLE "360_gap_analyses" ADD CONSTRAINT "360_gap_analyses_cycleId_fkey"
      FOREIGN KEY ("cycleId") REFERENCES "360_feedback_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pips_reviewId_fkey') THEN
    ALTER TABLE "pips" ADD CONSTRAINT "pips_reviewId_fkey"
      FOREIGN KEY ("reviewId") REFERENCES "performance_reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pip_mid_reviews_pipId_fkey') THEN
    ALTER TABLE "pip_mid_reviews" ADD CONSTRAINT "pip_mid_reviews_pipId_fkey"
      FOREIGN KEY ("pipId") REFERENCES "pips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pip_escalations_pipId_fkey') THEN
    ALTER TABLE "pip_escalations" ADD CONSTRAINT "pip_escalations_pipId_fkey"
      FOREIGN KEY ("pipId") REFERENCES "pips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'talent_matrix_entries_calibrationSessionId_fkey') THEN
    ALTER TABLE "talent_matrix_entries" ADD CONSTRAINT "talent_matrix_entries_calibrationSessionId_fkey"
      FOREIGN KEY ("calibrationSessionId") REFERENCES "talent_calibration_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'talent_calibration_sessions_reviewCycleId_fkey') THEN
    ALTER TABLE "talent_calibration_sessions" ADD CONSTRAINT "talent_calibration_sessions_reviewCycleId_fkey"
      FOREIGN KEY ("reviewCycleId") REFERENCES "review_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'talent_exit_plans_talentMatrixEntryId_fkey') THEN
    ALTER TABLE "talent_exit_plans" ADD CONSTRAINT "talent_exit_plans_talentMatrixEntryId_fkey"
      FOREIGN KEY ("talentMatrixEntryId") REFERENCES "talent_matrix_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
