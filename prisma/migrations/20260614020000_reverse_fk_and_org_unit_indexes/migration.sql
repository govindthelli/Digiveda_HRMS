-- PERF: cover trailing foreign-key columns that were previously only indexed as the
-- leading column of a composite key (or not at all), and reconcile schema.prisma with
-- DB-only indexes created by the gap-closure migration.
--
-- These indexes accelerate reverse FK lookups / cascade + restrict checks:
--   * role_permissions.permissionId           (PK is (roleId, permissionId) -> trailing col uncovered)
--   * employee_salary_components.componentId   (unique is (employeeSalaryId, componentId); componentId is onDelete: Restrict)
--   * payroll_loan_recoveries.payslipId        (unique is (payrollRunId, payslipId, loanId) -> payslipId uncovered)
--   * payroll_advance_recoveries.payslipId     (unique is (payrollRunId, payslipId, expenseAdvanceId) -> payslipId uncovered)
--
-- employees.teamId / employees.profitCenterId indexes already exist in the DB (created
-- by 20260605000000_modules_1to19_gap_closure); the IF NOT EXISTS guards make this a
-- no-op there and simply align schema.prisma with the existing DB objects.

CREATE INDEX IF NOT EXISTS "role_permissions_permissionId_idx"
  ON "role_permissions"("permissionId");

CREATE INDEX IF NOT EXISTS "employee_salary_components_componentId_idx"
  ON "employee_salary_components"("componentId");

CREATE INDEX IF NOT EXISTS "payroll_loan_recoveries_payslipId_idx"
  ON "payroll_loan_recoveries"("payslipId");

CREATE INDEX IF NOT EXISTS "payroll_advance_recoveries_payslipId_idx"
  ON "payroll_advance_recoveries"("payslipId");

-- Already created by the gap-closure migration; kept here so a fresh DB built from this
-- migration set matches schema.prisma's @@index([teamId]) / @@index([profitCenterId]).
CREATE INDEX IF NOT EXISTS "employees_teamId_idx" ON "employees"("teamId");
CREATE INDEX IF NOT EXISTS "employees_profitCenterId_idx" ON "employees"("profitCenterId");

-- PERF: the readiness "oldest pending" probe does
--   findFirst({ where: { status }, orderBy: { createdAt: 'asc' } })
-- on these outbox tables; a (status, createdAt) composite turns that status-filtered
-- sort into an index-driven top-1 lookup. (F366)
CREATE INDEX IF NOT EXISTS "webhook_dispatch_jobs_status_createdAt_idx"
  ON "webhook_dispatch_jobs"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "email_outbox_jobs_status_createdAt_idx"
  ON "email_outbox_jobs"("status", "createdAt");
