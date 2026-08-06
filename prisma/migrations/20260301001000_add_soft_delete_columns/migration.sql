-- Add soft-delete support columns required by current Prisma schema.
-- This fixes runtime errors like: column users.deletedAt does not exist.

ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "departments"
ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "designations"
ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "users_deletedAt_idx" ON "users"("deletedAt");

CREATE INDEX IF NOT EXISTS "departments_deletedAt_idx" ON "departments"("deletedAt");
CREATE INDEX IF NOT EXISTS "departments_companyId_deletedAt_idx" ON "departments"("companyId", "deletedAt");

CREATE INDEX IF NOT EXISTS "designations_deletedAt_idx" ON "designations"("deletedAt");
CREATE INDEX IF NOT EXISTS "designations_companyId_deletedAt_idx" ON "designations"("companyId", "deletedAt");
