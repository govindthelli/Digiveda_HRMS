-- HR_ADMIN must not prepare payroll (create/process/simulate). Revoke simulate if seeded; ensure no create/process rows.
DELETE FROM "role_permissions" rp
USING "permissions" p, "roles" r
WHERE rp."permissionId" = p.id
  AND rp."roleId" = r.id
  AND r."companyId" IS NULL
  AND r."code" = 'HR_ADMIN'
  AND p."code" IN ('payroll.run.create', 'payroll.run.process', 'payroll.run.simulate', 'payroll.run.submit');