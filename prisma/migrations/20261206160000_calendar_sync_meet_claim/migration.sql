-- Additive. Stores the Meet request id already sent to Google and a short
-- create-claim so a second worker does not insert the same interview event.
-- Existing interview and calendar rows are not rewritten.

ALTER TABLE "interview_calendar_syncs" ADD COLUMN "meetRequestId" TEXT;
ALTER TABLE "interview_calendar_syncs" ADD COLUMN "meetRequestStatus" TEXT;
ALTER TABLE "interview_calendar_syncs" ADD COLUMN "eventClaimedAt" TIMESTAMP(3);
ALTER TABLE "interview_calendar_syncs" ADD COLUMN "eventClaimedBy" TEXT;
