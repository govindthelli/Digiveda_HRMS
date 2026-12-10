-- Let employees read and write their own GPS duty trail. Does not turn the plan flag on.

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('c3d0a100-0000-4000-8000-000000000201', 'Read GPS tracking', 'attendance.tracking.read', 'attendance', 'read', 'Read duty locations', 'tracking', 'attendance.tracking.read', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('c3d0a100-0000-4000-8000-000000000202', 'Write GPS tracking', 'attendance.tracking.write', 'attendance', 'create', 'Start duty and send location points', 'tracking', 'attendance.tracking.write', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code IN ('attendance.tracking.read', 'attendance.tracking.write')
  AND r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
