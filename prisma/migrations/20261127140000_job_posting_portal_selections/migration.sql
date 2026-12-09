-- Phase 4: optional portal intent on a job posting. Nullable, so existing rows stay valid.
ALTER TABLE "job_postings" ADD COLUMN IF NOT EXISTS "portalSelections" JSONB;
