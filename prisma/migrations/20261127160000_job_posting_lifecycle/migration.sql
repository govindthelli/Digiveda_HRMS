-- Job posting lifecycle. Existing rows stay DRAFT, PUBLISHED, UNPUBLISHED, or ARCHIVED.
-- CLOSED is a new status. deletedAt and closedAt start empty, so current rows stay visible.
-- Auto-close stays off until a company sets settings.recruitment.autoCloseOnDueDate.
--
-- ADD VALUE runs in Prisma's migration transaction. Nothing in this file writes
-- the new CLOSED value. PostgreSQL 12 and newer allow ADD VALUE inside a
-- transaction as long as that value is not used until the transaction commits.
-- PostgreSQL 11 and older reject ADD VALUE inside a transaction.

ALTER TYPE "JobPostingStatus" ADD VALUE IF NOT EXISTS 'CLOSED';

ALTER TABLE "job_postings"
  ADD COLUMN "closedAt" TIMESTAMP(3),
  ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE INDEX "job_postings_companyId_dueDate_idx" ON "job_postings"("companyId", "dueDate");
CREATE INDEX "job_postings_deletedAt_idx" ON "job_postings"("deletedAt");

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES (
  md5('recruitment.job_posting.delete')::uuid,
  'Delete job postings',
  'recruitment.job_posting.delete',
  'recruitment',
  'delete',
  'Soft-delete a job posting after it is closed and its portal listings are finished',
  'job_posting',
  'recruitment.job_posting.delete',
  'COMPANY',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code = 'recruitment.job_posting.delete'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
