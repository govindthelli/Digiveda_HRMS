-- Additive Phase 4 catalog for Recruitment list/create and attendance shift read.
-- Does not drop, rename, or rewrite existing user/company/role rows.

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('a1000000-0000-4000-8000-000000000024', 'List candidates in the company talent pool', 'recruitment.candidate.read', 'recruitment', 'read', 'List candidates in the actor company', 'candidate', 'recruitment.candidate.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000025', 'List job postings in the company', 'recruitment.job.read', 'recruitment', 'read', 'List job postings in the actor company', 'job', 'recruitment.job.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000026', 'Create a job offer', 'recruitment.offer.create', 'recruitment', 'create', 'Create a job offer from an application', 'offer', 'recruitment.offer.create', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000027', 'List job offers in the company', 'recruitment.offer.read', 'recruitment', 'read', 'List job offers in the actor company', 'offer', 'recruitment.offer.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000028', 'List shift assignments in scope', 'attendance.shift.read', 'attendance', 'read', 'List shift assignments in scope', 'shift', 'attendance.shift.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
