-- Additive: who a replacement requisition is backfilling. Nullable, no existing rows rewritten.
ALTER TABLE "job_requisitions" ADD COLUMN IF NOT EXISTS "replacementEmployeeId" TEXT;
