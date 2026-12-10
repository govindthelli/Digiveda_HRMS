-- Catalog rows for on-duty requests. Existing role and employee rows are not changed.

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('c3d0a100-0000-4000-8000-000000000091', 'Read on-duty requests', 'attendance.onduty.read', 'attendance', 'read', 'File and read on-duty requests in scope', 'onduty', 'attendance.onduty.read', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('c3d0a100-0000-4000-8000-000000000092', 'Decide on-duty requests', 'attendance.onduty.decide', 'attendance', 'update', 'Approve or reject an on-duty request', 'onduty', 'attendance.onduty.decide', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code = 'attendance.onduty.read'
  AND r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code = 'attendance.onduty.decide'
  AND r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
