-- Additive permission catalog for the scheduled report delivery ledger.
-- Ids are derived from the permission code, as in 20261123120000_job_portal_permissions.
-- No legacy reports:* code grants these (see permission-compat.ts): delivery records hold
-- full recipient addresses, and a resend sends report data again.
-- Does not change or remove any existing permission or grant.

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  (md5('reports.scheduled_delivery.read')::uuid, 'Read scheduled report deliveries', 'reports.scheduled_delivery.read', 'reports', 'read', 'View scheduled report runs, per-recipient delivery records and attempt history', 'scheduled_delivery', 'reports.scheduled_delivery.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('reports.scheduled_delivery.resend')::uuid, 'Resend scheduled report deliveries', 'reports.scheduled_delivery.resend', 'reports', 'resend', 'Manually resend a failed or uncertain scheduled report delivery, with a reason', 'scheduled_delivery', 'reports.scheduled_delivery.resend', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (md5('reports.scheduled_delivery.manage')::uuid, 'Manage scheduled report delivery ledger', 'reports.scheduled_delivery.manage', 'reports', 'manage', 'Turn the scheduled report delivery ledger on or off for the company', 'scheduled_delivery', 'reports.scheduled_delivery.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Company administrators: all three. ADMIN is an explicit grant here, not a guard bypass.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code IN (
  'reports.scheduled_delivery.read',
  'reports.scheduled_delivery.resend',
  'reports.scheduled_delivery.manage'
)
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- HR administrators view delivery records. Resend is granted per company on /settings/roles.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON p.code = 'reports.scheduled_delivery.read'
WHERE r.code = 'HR_ADMIN'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
