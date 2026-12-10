-- Employees can read published internal job postings. No existing rows are rewritten.

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('a1000000-0000-4000-8000-000000000030', 'Read internal job postings', 'recruitment.job.internal.read', 'recruitment', 'read', 'List published jobs that are open to employees', 'job', 'recruitment.job.internal.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code = 'recruitment.job.internal.read'
  AND r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
