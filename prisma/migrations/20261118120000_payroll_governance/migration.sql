-- Payroll governance: maker-checker, two-person unlock, reversed payslip history,
-- and canonical payroll permissions. Additive only; existing rows are not changed.

ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "paidById" TEXT;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "unlockRequestedById" TEXT;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "unlockRequestedAt" TIMESTAMP(3);
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "unlockReason" TEXT;

ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMP(3);
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "reversedById" TEXT;
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "reversalReason" TEXT;

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('b7a1e2c0-5a11-4f00-9a00-000000000101', 'Read payroll runs', 'payroll.run.read', 'payroll', 'read', 'View payroll runs, exceptions and failed payments', 'run', 'payroll.run.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000102', 'Create payroll runs', 'payroll.run.create', 'payroll', 'create', 'Create a payroll run', 'run', 'payroll.run.create', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000103', 'Simulate payroll runs', 'payroll.run.simulate', 'payroll', 'update', 'Simulate a payroll run without saving payslips', 'run', 'payroll.run.simulate', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000104', 'Process payroll runs', 'payroll.run.process', 'payroll', 'update', 'Queue a payroll run for processing', 'run', 'payroll.run.process', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000105', 'Correct payroll runs', 'payroll.run.correct', 'payroll', 'update', 'Save manual payroll corrections', 'run', 'payroll.run.correct', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000106', 'Lock payroll runs', 'payroll.run.lock', 'payroll', 'update', 'Lock a processed payroll run', 'run', 'payroll.run.lock', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000107', 'Unlock payroll runs', 'payroll.run.unlock', 'payroll', 'update', 'Request or approve unlocking a locked payroll run', 'run', 'payroll.run.unlock', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000108', 'Approve payroll runs', 'payroll.run.approve', 'payroll', 'update', 'Approve a locked payroll run', 'run', 'payroll.run.approve', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000109', 'Mark payroll paid', 'payroll.run.pay', 'payroll', 'update', 'Mark an approved payroll run as paid', 'run', 'payroll.run.pay', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000110', 'Reverse payroll runs', 'payroll.run.reverse', 'payroll', 'update', 'Reverse an approved or paid payroll run', 'run', 'payroll.run.reverse', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000111', 'Cancel payroll runs', 'payroll.run.cancel', 'payroll', 'update', 'Cancel a payroll run', 'run', 'payroll.run.cancel', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000112', 'Generate bank files', 'payroll.bankfile.generate', 'payroll', 'update', 'Generate the bank disbursement file for an approved run', 'bankfile', 'payroll.bankfile.generate', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000113', 'Manage payroll payments', 'payroll.payment.manage', 'payroll', 'update', 'Import payment confirmations and mark disbursements', 'payment', 'payroll.payment.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000114', 'Read payslips', 'payroll.payslip.read', 'payroll', 'read', 'View payslips in scope', 'payslip', 'payroll.payslip.read', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000115', 'Email payslips', 'payroll.payslip.email', 'payroll', 'update', 'Email a payslip in scope', 'payslip', 'payroll.payslip.email', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000116', 'Read payslip templates', 'payroll.template.read', 'payroll', 'read', 'View payslip templates', 'template', 'payroll.template.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000117', 'Manage payslip templates', 'payroll.template.manage', 'payroll', 'create', 'Create or update payslip templates', 'template', 'payroll.template.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000118', 'Read statutory payroll data', 'payroll.statutory.read', 'payroll', 'read', 'View statutory summaries, filings, profiles and reports', 'statutory', 'payroll.statutory.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000119', 'Manage statutory payroll data', 'payroll.statutory.manage', 'payroll', 'update', 'Generate statutory filings and edit statutory profiles', 'statutory', 'payroll.statutory.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000120', 'Raise PF requests', 'payroll.pf.request', 'payroll', 'update', 'Raise a PF transfer, withdrawal or advance request', 'pf', 'payroll.pf.request', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000121', 'Read PF requests', 'payroll.pf.read', 'payroll', 'read', 'View PF requests', 'pf', 'payroll.pf.read', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000122', 'Manage PF requests', 'payroll.pf.manage', 'payroll', 'update', 'Change PF request status', 'pf', 'payroll.pf.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000123', 'Read full and final', 'payroll.fnf.read', 'payroll', 'read', 'View full and final settlements in scope', 'fnf', 'payroll.fnf.read', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000124', 'Create full and final', 'payroll.fnf.create', 'payroll', 'create', 'Initiate a full and final settlement', 'fnf', 'payroll.fnf.create', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000125', 'Manage full and final', 'payroll.fnf.manage', 'payroll', 'update', 'Update full and final, clearances and exit documents', 'fnf', 'payroll.fnf.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b7a1e2c0-5a11-4f00-9a00-000000000126', 'Approve full and final', 'payroll.fnf.approve', 'payroll', 'update', 'Approve or pay a full and final settlement', 'fnf', 'payroll.fnf.approve', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Grants mirror the @Roles each route already had, so no role gains or loses access.
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r."id", p."id", CAST(g.scope AS "AccessScope"), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (
  VALUES
    ('payroll.run.read', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.read', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.run.read', 'HR_ADMIN', 'COMPANY'), ('payroll.run.read', 'FINANCE_MANAGER', 'COMPANY'),
    ('payroll.run.create', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.create', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.simulate', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.simulate', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.run.simulate', 'HR_ADMIN', 'COMPANY'),
    ('payroll.run.process', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.process', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.correct', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.correct', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.lock', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.lock', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.unlock', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.unlock', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.approve', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.approve', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.pay', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.pay', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.reverse', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.reverse', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.run.cancel', 'SUPER_ADMIN', 'COMPANY'), ('payroll.run.cancel', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.bankfile.generate', 'SUPER_ADMIN', 'COMPANY'), ('payroll.bankfile.generate', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.payment.manage', 'SUPER_ADMIN', 'COMPANY'), ('payroll.payment.manage', 'FINANCE_ADMIN', 'COMPANY'),
    ('payroll.payslip.read', 'SUPER_ADMIN', 'COMPANY'), ('payroll.payslip.read', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.payslip.read', 'HR_ADMIN', 'COMPANY'), ('payroll.payslip.read', 'MANAGER', 'OWN'), ('payroll.payslip.read', 'EMPLOYEE', 'OWN'),
    ('payroll.payslip.email', 'SUPER_ADMIN', 'COMPANY'), ('payroll.payslip.email', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.payslip.email', 'HR_ADMIN', 'COMPANY'), ('payroll.payslip.email', 'EMPLOYEE', 'OWN'),
    ('payroll.template.read', 'SUPER_ADMIN', 'COMPANY'), ('payroll.template.read', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.template.read', 'HR_ADMIN', 'COMPANY'),
    ('payroll.template.manage', 'SUPER_ADMIN', 'COMPANY'), ('payroll.template.manage', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.template.manage', 'HR_ADMIN', 'COMPANY'),
    ('payroll.statutory.read', 'SUPER_ADMIN', 'COMPANY'), ('payroll.statutory.read', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.statutory.read', 'HR_ADMIN', 'COMPANY'), ('payroll.statutory.read', 'FINANCE_MANAGER', 'COMPANY'),
    ('payroll.statutory.manage', 'SUPER_ADMIN', 'COMPANY'), ('payroll.statutory.manage', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.statutory.manage', 'HR_ADMIN', 'COMPANY'),
    ('payroll.pf.request', 'SUPER_ADMIN', 'COMPANY'), ('payroll.pf.request', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.pf.request', 'HR_ADMIN', 'COMPANY'), ('payroll.pf.request', 'EMPLOYEE', 'OWN'),
    ('payroll.pf.read', 'SUPER_ADMIN', 'COMPANY'), ('payroll.pf.read', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.pf.read', 'HR_ADMIN', 'COMPANY'), ('payroll.pf.read', 'FINANCE_MANAGER', 'COMPANY'),
    ('payroll.pf.manage', 'SUPER_ADMIN', 'COMPANY'), ('payroll.pf.manage', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.pf.manage', 'HR_ADMIN', 'COMPANY'),
    ('payroll.fnf.read', 'SUPER_ADMIN', 'COMPANY'), ('payroll.fnf.read', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.fnf.read', 'HR_ADMIN', 'COMPANY'), ('payroll.fnf.read', 'EMPLOYEE', 'OWN'),
    ('payroll.fnf.create', 'SUPER_ADMIN', 'COMPANY'), ('payroll.fnf.create', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.fnf.create', 'HR_ADMIN', 'COMPANY'),
    ('payroll.fnf.manage', 'SUPER_ADMIN', 'COMPANY'), ('payroll.fnf.manage', 'FINANCE_ADMIN', 'COMPANY'), ('payroll.fnf.manage', 'HR_ADMIN', 'COMPANY'),
    ('payroll.fnf.approve', 'SUPER_ADMIN', 'COMPANY'), ('payroll.fnf.approve', 'FINANCE_ADMIN', 'COMPANY')
) AS g(code, role_code, scope)
JOIN "permissions" p ON p."code" = g.code
JOIN "roles" r ON r."code" = g.role_code
ON CONFLICT DO NOTHING;
