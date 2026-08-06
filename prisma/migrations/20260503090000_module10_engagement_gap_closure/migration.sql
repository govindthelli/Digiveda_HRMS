-- Module 10 employee engagement gap closure:
-- durable automated recognition event tracking and one-vote-per-employee social poll voting.

ALTER TABLE "recognitions" DROP CONSTRAINT IF EXISTS "recognitions_giverId_fkey";
ALTER TABLE "recognitions" ALTER COLUMN "giverId" DROP NOT NULL;
ALTER TABLE "recognitions" ADD CONSTRAINT "recognitions_giverId_fkey" FOREIGN KEY ("giverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "recognition_automation_events" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "recognitionId" TEXT NOT NULL,
  "type" "RecognitionType" NOT NULL,
  "eventKey" TEXT NOT NULL,
  "eventDate" TIMESTAMP(3) NOT NULL,
  "yearsOfService" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recognition_automation_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "social_poll_votes" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "optionIndex" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "social_poll_votes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "recognition_automation_events_recognitionId_key" ON "recognition_automation_events"("recognitionId");
CREATE UNIQUE INDEX IF NOT EXISTS "recognition_automation_events_employeeId_type_eventKey_key" ON "recognition_automation_events"("employeeId", "type", "eventKey");
CREATE INDEX IF NOT EXISTS "recognition_automation_events_employeeId_idx" ON "recognition_automation_events"("employeeId");
CREATE INDEX IF NOT EXISTS "recognition_automation_events_type_idx" ON "recognition_automation_events"("type");
CREATE INDEX IF NOT EXISTS "recognition_automation_events_eventDate_idx" ON "recognition_automation_events"("eventDate");

CREATE UNIQUE INDEX IF NOT EXISTS "social_poll_votes_postId_employeeId_key" ON "social_poll_votes"("postId", "employeeId");
CREATE INDEX IF NOT EXISTS "social_poll_votes_postId_idx" ON "social_poll_votes"("postId");
CREATE INDEX IF NOT EXISTS "social_poll_votes_employeeId_idx" ON "social_poll_votes"("employeeId");

ALTER TABLE "recognition_automation_events" ADD CONSTRAINT "recognition_automation_events_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recognition_automation_events" ADD CONSTRAINT "recognition_automation_events_recognitionId_fkey" FOREIGN KEY ("recognitionId") REFERENCES "recognitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "social_poll_votes" ADD CONSTRAINT "social_poll_votes_postId_fkey" FOREIGN KEY ("postId") REFERENCES "social_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "social_poll_votes" ADD CONSTRAINT "social_poll_votes_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
