-- CreateEnum
CREATE TYPE "DocumentAccessLevel" AS ENUM ('PRIVATE', 'MANAGER', 'HR', 'ADMIN');

-- AlterTable
ALTER TABLE "documents"
ADD COLUMN "accessLevel_new" "DocumentAccessLevel" NOT NULL DEFAULT 'PRIVATE';

-- Backfill existing string values into the new enum column
UPDATE "documents"
SET "accessLevel_new" = CASE UPPER(COALESCE("accessLevel", ''))
  WHEN 'MANAGER' THEN 'MANAGER'::"DocumentAccessLevel"
  WHEN 'HR' THEN 'HR'::"DocumentAccessLevel"
  WHEN 'ADMIN' THEN 'ADMIN'::"DocumentAccessLevel"
  ELSE 'PRIVATE'::"DocumentAccessLevel"
END;

-- Tighten secure defaults for the vault
UPDATE "documents"
SET "isConfidential" = TRUE
WHERE "isConfidential" IS NULL;

ALTER TABLE "documents"
ALTER COLUMN "isConfidential" SET DEFAULT TRUE,
ALTER COLUMN "accessLevel_new" SET DEFAULT 'PRIVATE';

ALTER TABLE "documents"
DROP COLUMN "accessLevel";

ALTER TABLE "documents"
RENAME COLUMN "accessLevel_new" TO "accessLevel";

-- Rebuild the composite index because the column type changed
DROP INDEX IF EXISTS "documents_isConfidential_accessLevel_idx";

CREATE INDEX "documents_isConfidential_accessLevel_idx" ON "documents"("isConfidential", "accessLevel");
