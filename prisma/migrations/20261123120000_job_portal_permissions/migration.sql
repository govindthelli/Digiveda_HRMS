-- Additive job-portal permission catalog.
-- Ids are derived from the permission code so they cannot collide with a hardcoded catalog id.
-- Does not change recruitment.job.read or rewrite existing grants.

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  (md5('recruitment.job_portal.manage')::uuid, 'Manage job portal connections', 'recruitment.job_portal.manage', 'recruitment', 'manage', 'Manage company job portal connections', 'job_portal', 'recruitment.job_portal.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('recruitment.job_portal.read')::uuid, 'Read job portal status', 'recruitment.job_portal.read', 'recruitment', 'read', 'View company job portal connections and posting status', 'job_portal', 'recruitment.job_portal.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('recruitment.job_portal.publish')::uuid, 'Publish jobs to portals', 'recruitment.job_portal.publish', 'recruitment', 'publish', 'Queue a published job for enabled portals', 'job_portal', 'recruitment.job_portal.publish', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('recruitment.job_portal.retry')::uuid, 'Retry portal publishing', 'recruitment.job_portal.retry', 'recruitment', 'retry', 'Retry a failed portal posting', 'job_portal', 'recruitment.job_portal.retry', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('recruitment.job_portal.close')::uuid, 'Close portal postings', 'recruitment.job_portal.close', 'recruitment', 'close', 'Request closure of a portal posting', 'job_portal', 'recruitment.job_portal.close', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Company-scoped grants. ADMIN is explicit here; it is not a guard bypass.
-- Permission ids are resolved by code, not copied from the insert above.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code IN (
  'recruitment.job_portal.manage',
  'recruitment.job_portal.read',
  'recruitment.job_portal.publish',
  'recruitment.job_portal.retry',
  'recruitment.job_portal.close'
)
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code IN (
  'recruitment.job_portal.read',
  'recruitment.job_portal.publish',
  'recruitment.job_portal.retry',
  'recruitment.job_portal.close'
)
WHERE r.code = 'HR_MANAGER'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code = 'recruitment.job_portal.read'
WHERE r.code = 'MANAGER'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
