-- Additive performance-cycle fields. Does not drop, rename, or rewrite existing rows.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GoalCompletionStatus') THEN
    CREATE TYPE "GoalCompletionStatus" AS ENUM (
      'NOT_SUBMITTED',
      'PENDING_VERIFICATION',
      'CHANGES_REQUESTED',
      'VERIFIED'
    );
  END IF;
END $$;

ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "goalSubmissionDeadline" TIMESTAMP(3);
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "resultsPublicationDate" TIMESTAMP(3);
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "resultsPublishedAt" TIMESTAMP(3);
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "activatedAt" TIMESTAMP(3);

ALTER TABLE "goals" ADD COLUMN IF NOT EXISTS "completionStatus" "GoalCompletionStatus" NOT NULL DEFAULT 'NOT_SUBMITTED';
ALTER TABLE "goals" ADD COLUMN IF NOT EXISTS "completionSubmittedAt" TIMESTAMP(3);
ALTER TABLE "goals" ADD COLUMN IF NOT EXISTS "completionVerifiedAt" TIMESTAMP(3);
ALTER TABLE "goals" ADD COLUMN IF NOT EXISTS "completionVerifiedById" TEXT;
ALTER TABLE "goals" ADD COLUMN IF NOT EXISTS "completionNotes" TEXT;
ALTER TABLE "goals" ADD COLUMN IF NOT EXISTS "reviewCycleId" TEXT;

CREATE INDEX IF NOT EXISTS "goals_reviewCycleId_idx" ON "goals"("reviewCycleId");
CREATE INDEX IF NOT EXISTS "goals_completionVerifiedById_idx" ON "goals"("completionVerifiedById");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'goals_completionVerifiedById_fkey'
  ) THEN
    ALTER TABLE "goals"
      ADD CONSTRAINT "goals_completionVerifiedById_fkey"
      FOREIGN KEY ("completionVerifiedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'goals_reviewCycleId_fkey'
  ) THEN
    ALTER TABLE "goals"
      ADD CONSTRAINT "goals_reviewCycleId_fkey"
      FOREIGN KEY ("reviewCycleId") REFERENCES "review_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

INSERT INTO "notification_templates" ("id", "companyId", "eventKey", "channel", "language", "subject", "body", "isActive", "createdAt", "updatedAt")
VALUES
  ('b1000000-0000-4000-8000-000000000050', NULL, 'goal.completion.submitted', 'IN_APP', 'en', 'A goal is ready to verify', '{{title}} is ready for you to verify.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000051', NULL, 'goal.completion.verified', 'IN_APP', 'en', 'Your goal was verified', '{{title}} was verified.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000052', NULL, 'review.self.submitted', 'IN_APP', 'en', 'Self assessment submitted', 'A self assessment is ready for manager review.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000053', NULL, 'review.manager.submitted', 'IN_APP', 'en', 'Manager assessment submitted', 'The manager assessment was submitted.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000054', NULL, 'review.published', 'IN_APP', 'en', 'Your performance result is ready', 'Your final performance result is ready to view.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
