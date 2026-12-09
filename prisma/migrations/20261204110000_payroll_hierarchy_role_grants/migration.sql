-- Additive: payroll hierarchy permissions + HR_MANAGER operational grants.

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r."id", p."id", CAST(g.scope AS "AccessScope"), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (
  VALUES
    ('payroll.run.submit', 'HR_MANAGER', 'COMPANY'),
    ('payroll.run.verify', 'HR_ADMIN', 'COMPANY'),
    ('payroll.run.pay', 'HR_ADMIN', 'COMPANY'),
    ('payroll.run.create', 'HR_MANAGER', 'COMPANY'),
    ('payroll.run.process', 'HR_MANAGER', 'COMPANY'),
    ('payroll.run.read', 'HR_MANAGER', 'COMPANY')
) AS g(code, role_code, scope)
JOIN "permissions" p ON p."code" = g.code
JOIN "roles" r ON r."code" = g.role_code
ON CONFLICT DO NOTHING;