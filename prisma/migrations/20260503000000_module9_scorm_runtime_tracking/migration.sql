-- Module 9 SCORM runtime tracking:
-- Persists SCORM 1.2 / SCORM 2004 CMI data model values per learner per module so the
-- LMS can serve the SCORM JS runtime API (Initialize / GetValue / SetValue / Commit / Terminate)
-- without losing suspend_data, completion_status, score, or accumulated total time across sessions.

ALTER TABLE "course_module_progress"
  ADD COLUMN IF NOT EXISTS "scormCmiData" JSONB,
  ADD COLUMN IF NOT EXISTS "scormCompletion" TEXT,
  ADD COLUMN IF NOT EXISTS "scormSuccess" TEXT,
  ADD COLUMN IF NOT EXISTS "scormScoreScaled" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "scormScoreRaw" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "scormSessionTime" INTEGER,
  ADD COLUMN IF NOT EXISTS "scormTotalTime" INTEGER NOT NULL DEFAULT 0;
