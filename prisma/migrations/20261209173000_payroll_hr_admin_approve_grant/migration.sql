-- Additive grant so HR_ADMIN can send a submitted payroll run back.
-- HR_MANAGER is intentionally not included.

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r."id", p."id", CAST('COMPANY' AS "AccessScope"), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "permissions" p
JOIN "roles" r ON r."code" = 'HR_ADMIN' AND r."companyId" IS NULL
WHERE p."code" = 'payroll.run.approve'
ON CONFLICT DO NOTHING;
