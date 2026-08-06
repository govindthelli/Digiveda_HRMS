-- Modules 1-19 gap closure migration (2026-06-05)
-- 1) M2: allow employees to be assigned to Team / Profit-Center organization units (Option A: OrganizationUnit-backed).
-- 2) M2 cleanup: drop the never-written dedicated business_units / cost_centers / profit_centers / teams tables.
-- 3) M17: add FK from thread_messages.senderEmployeeId -> employees.id so the sender can be resolved.
-- Idempotent where practical.

-- ---------------------------------------------------------------------------
-- 1) M2: Employee Team / Profit-Center membership columns -> organization_units
-- ---------------------------------------------------------------------------
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "teamId" TEXT;
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "profitCenterId" TEXT;

CREATE INDEX IF NOT EXISTS "employees_teamId_idx" ON "employees"("teamId");
CREATE INDEX IF NOT EXISTS "employees_profitCenterId_idx" ON "employees"("profitCenterId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'employees_teamId_fkey'
  ) THEN
    ALTER TABLE "employees"
      ADD CONSTRAINT "employees_teamId_fkey"
      FOREIGN KEY ("teamId") REFERENCES "organization_units"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'employees_profitCenterId_fkey'
  ) THEN
    ALTER TABLE "employees"
      ADD CONSTRAINT "employees_profitCenterId_fkey"
      FOREIGN KEY ("profitCenterId") REFERENCES "organization_units"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3) M17: thread_messages.senderEmployeeId -> employees.id (resolve sender name)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'thread_messages_senderEmployeeId_fkey'
  ) THEN
    ALTER TABLE "thread_messages"
      ADD CONSTRAINT "thread_messages_senderEmployeeId_fkey"
      FOREIGN KEY ("senderEmployeeId") REFERENCES "employees"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2) M2 cleanup: drop dead dedicated org tables (never written to; superseded by organization_units).
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS "business_units" CASCADE;
DROP TABLE IF EXISTS "cost_centers" CASCADE;
DROP TABLE IF EXISTS "profit_centers" CASCADE;
DROP TABLE IF EXISTS "teams" CASCADE;

-- M19 cleanup: drop the never-read freeform successors JSON column (nominations relation is authoritative).
ALTER TABLE "succession_plans" DROP COLUMN IF EXISTS "successors";

-- ---------------------------------------------------------------------------
-- 4) M5: audit table for loan EMIs recovered through a payroll run (idempotency + FnF correctness)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "payroll_loan_recoveries" (
  "id" TEXT NOT NULL,
  "payrollRunId" TEXT NOT NULL,
  "payslipId" TEXT NOT NULL,
  "loanId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payroll_loan_recoveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "payroll_loan_recoveries_payrollRunId_payslipId_loanId_key"
  ON "payroll_loan_recoveries"("payrollRunId", "payslipId", "loanId");
CREATE INDEX IF NOT EXISTS "payroll_loan_recoveries_payrollRunId_idx"
  ON "payroll_loan_recoveries"("payrollRunId");
CREATE INDEX IF NOT EXISTS "payroll_loan_recoveries_loanId_idx"
  ON "payroll_loan_recoveries"("loanId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'payroll_loan_recoveries_payrollRunId_fkey') THEN
    ALTER TABLE "payroll_loan_recoveries" ADD CONSTRAINT "payroll_loan_recoveries_payrollRunId_fkey"
      FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'payroll_loan_recoveries_payslipId_fkey') THEN
    ALTER TABLE "payroll_loan_recoveries" ADD CONSTRAINT "payroll_loan_recoveries_payslipId_fkey"
      FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'payroll_loan_recoveries_loanId_fkey') THEN
    ALTER TABLE "payroll_loan_recoveries" ADD CONSTRAINT "payroll_loan_recoveries_loanId_fkey"
      FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
