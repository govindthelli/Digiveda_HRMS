-- Public-display snapshot on job postings. Existing rows stay DRAFT or PUBLISHED.
-- New columns are nullable, except the two flags, which default to false.

ALTER TABLE "job_postings"
  ADD COLUMN "jobType" TEXT,
  ADD COLUMN "hiringType" TEXT,
  ADD COLUMN "jobLevel" TEXT,
  ADD COLUMN "category" TEXT,
  ADD COLUMN "numberOfOpenings" INTEGER,
  ADD COLUMN "isConfidential" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "dueDate" DATE,
  ADD COLUMN "locationLabel" TEXT,
  ADD COLUMN "skills" JSONB,
  ADD COLUMN "minExperience" INTEGER,
  ADD COLUMN "maxExperience" INTEGER,
  ADD COLUMN "salaryMin" DECIMAL(12, 2),
  ADD COLUMN "salaryMax" DECIMAL(12, 2),
  ADD COLUMN "salaryCurrency" TEXT,
  ADD COLUMN "salaryFrequency" TEXT,
  ADD COLUMN "showSalary" BOOLEAN NOT NULL DEFAULT false;

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES (
  md5('recruitment.job_posting.read_confidential')::uuid,
  'Read confidential job postings',
  'recruitment.job_posting.read_confidential',
  'recruitment',
  'read',
  'View a confidential job posting on the career page and the internal list',
  'job_posting',
  'recruitment.job_posting.read_confidential',
  'COMPANY',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code = 'recruitment.job_posting.read_confidential'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
