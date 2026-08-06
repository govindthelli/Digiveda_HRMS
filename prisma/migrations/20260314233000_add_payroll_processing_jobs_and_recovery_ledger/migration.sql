CREATE TYPE "PayrollProcessingJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "payroll_processing_jobs" (
    "id" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "PayrollProcessingJobStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAttemptAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "completedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_processing_jobs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "payroll_advance_recoveries" (
    "id" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "expenseAdvanceId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_advance_recoveries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "payroll_processing_jobs_payrollRunId_idx" ON "payroll_processing_jobs"("payrollRunId");
CREATE INDEX "payroll_processing_jobs_status_nextAttemptAt_idx" ON "payroll_processing_jobs"("status", "nextAttemptAt");
CREATE INDEX "payroll_processing_jobs_createdAt_idx" ON "payroll_processing_jobs"("createdAt");

CREATE UNIQUE INDEX "payroll_advance_recoveries_payrollRunId_payslipId_expenseAdv_key" ON "payroll_advance_recoveries"("payrollRunId", "payslipId", "expenseAdvanceId");
CREATE INDEX "payroll_advance_recoveries_payrollRunId_idx" ON "payroll_advance_recoveries"("payrollRunId");
CREATE INDEX "payroll_advance_recoveries_expenseAdvanceId_idx" ON "payroll_advance_recoveries"("expenseAdvanceId");

ALTER TABLE "payroll_processing_jobs"
    ADD CONSTRAINT "payroll_processing_jobs_payrollRunId_fkey"
    FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payroll_advance_recoveries"
    ADD CONSTRAINT "payroll_advance_recoveries_payrollRunId_fkey"
    FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payroll_advance_recoveries"
    ADD CONSTRAINT "payroll_advance_recoveries_payslipId_fkey"
    FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payroll_advance_recoveries"
    ADD CONSTRAINT "payroll_advance_recoveries_expenseAdvanceId_fkey"
    FOREIGN KEY ("expenseAdvanceId") REFERENCES "expense_advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
