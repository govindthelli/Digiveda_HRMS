-- CreateEnum
CREATE TYPE "LeaveApprovalMode" AS ENUM ('SINGLE_LEVEL', 'MULTI_LEVEL', 'PARALLEL', 'AUTO');

-- CreateEnum
CREATE TYPE "LeaveApprovalStepStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "LeaveLedgerEntryType" AS ENUM ('ACCRUAL', 'CARRY_FORWARD', 'LAPSE', 'ADJUSTMENT', 'UTILIZATION', 'CANCELLATION', 'ENCASHMENT');

-- CreateEnum
CREATE TYPE "LeaveEncashmentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "QuarterDayPeriod" AS ENUM ('FIRST_QUARTER', 'SECOND_QUARTER', 'THIRD_QUARTER', 'FOURTH_QUARTER');

-- CreateEnum
CREATE TYPE "HolidayCompensationType" AS ENUM ('NONE', 'COMP_OFF', 'OVERTIME_PAY', 'BOTH');

-- AlterTable
ALTER TABLE "comp_offs" ADD COLUMN     "approvalComments" TEXT,
ADD COLUMN     "earnedOnHolidayId" TEXT,
ADD COLUMN     "expiryAlertSentAt" TIMESTAMP(3),
ADD COLUMN     "lapseNotifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "holidays" ADD COLUMN     "compensationType" "HolidayCompensationType" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "defaultCompOffValidityDays" INTEGER,
ADD COLUMN     "maxOptionalSelectionsPerEmployee" INTEGER,
ADD COLUMN     "requiresHolidayWorkApproval" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "leave_balances" ADD COLUMN     "carryForwardExpiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN     "approvalMode" "LeaveApprovalMode" NOT NULL DEFAULT 'SINGLE_LEVEL',
ADD COLUMN     "attendanceSyncedAt" TIMESTAMP(3),
ADD COLUMN     "autoApprovedAt" TIMESTAMP(3),
ADD COLUMN     "coveringNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "hours" DECIMAL(4,2),
ADD COLUMN     "isHourly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isQuarterDay" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "payrollSyncedAt" TIMESTAMP(3),
ADD COLUMN     "quarterDayPeriod" "QuarterDayPeriod",
ADD COLUMN     "recurrenceGroupId" TEXT,
ADD COLUMN     "requestedByEmployeeId" TEXT,
ADD COLUMN     "teamNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "workflowMeta" JSONB;

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "accrualCap" DECIMAL(5,2),
ADD COLUMN     "allowOnBehalf" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "allowQuarterDay" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowRecurring" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "approvalMode" "LeaveApprovalMode" NOT NULL DEFAULT 'SINGLE_LEVEL',
ADD COLUMN     "autoApproveUpToDays" DECIMAL(5,2),
ADD COLUMN     "blackoutPeriods" JSONB,
ADD COLUMN     "blockHolidayAdjacency" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "clubbingRestrictedWith" JSONB,
ADD COLUMN     "encashmentRatePerDay" DECIMAL(10,2),
ADD COLUMN     "hrApprovalRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "managerApprovalRequired" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "maritalStatusApplicability" JSONB,
ADD COLUMN     "maxEncashmentPerYear" INTEGER,
ADD COLUMN     "minTeamAvailabilityPercent" INTEGER,
ADD COLUMN     "parallelApprovalEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "peakSeasonPeriods" JSONB,
ADD COLUMN     "proRataForExits" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "proRataForJoiners" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "requiresCoveringEmployee" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "restrictedDepartmentIds" JSONB,
ADD COLUMN     "tenureAccrualRules" JSONB;

-- CreateTable
CREATE TABLE "leave_approval_steps" (
    "id" TEXT NOT NULL,
    "leaveRequestId" TEXT NOT NULL,
    "approverId" TEXT NOT NULL,
    "delegatedFromId" TEXT,
    "level" INTEGER NOT NULL DEFAULT 1,
    "parallelGroup" TEXT,
    "status" "LeaveApprovalStepStatus" NOT NULL DEFAULT 'PENDING',
    "comments" TEXT,
    "actedAt" TIMESTAMP(3),
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balance_ledger" (
    "id" TEXT NOT NULL,
    "leaveBalanceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "entryType" "LeaveLedgerEntryType" NOT NULL,
    "days" DECIMAL(5,2) NOT NULL,
    "note" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_balance_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "optional_holiday_selections" (
    "id" TEXT NOT NULL,
    "holidayId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "optional_holiday_selections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_encashments" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "requestedDays" DECIMAL(5,2) NOT NULL,
    "encashmentRate" DECIMAL(10,2) NOT NULL,
    "payoutAmount" DECIMAL(12,2) NOT NULL,
    "status" "LeaveEncashmentStatus" NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "comments" TEXT,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_encashments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_approval_steps_leaveRequestId_idx" ON "leave_approval_steps"("leaveRequestId");

-- CreateIndex
CREATE INDEX "leave_approval_steps_approverId_status_idx" ON "leave_approval_steps"("approverId", "status");

-- CreateIndex
CREATE INDEX "leave_approval_steps_delegatedFromId_idx" ON "leave_approval_steps"("delegatedFromId");

-- CreateIndex
CREATE INDEX "leave_approval_steps_level_parallelGroup_idx" ON "leave_approval_steps"("level", "parallelGroup");

-- CreateIndex
CREATE INDEX "leave_balance_ledger_leaveBalanceId_idx" ON "leave_balance_ledger"("leaveBalanceId");

-- CreateIndex
CREATE INDEX "leave_balance_ledger_employeeId_year_idx" ON "leave_balance_ledger"("employeeId", "year");

-- CreateIndex
CREATE INDEX "leave_balance_ledger_leaveTypeId_year_idx" ON "leave_balance_ledger"("leaveTypeId", "year");

-- CreateIndex
CREATE INDEX "leave_balance_ledger_entryType_createdAt_idx" ON "leave_balance_ledger"("entryType", "createdAt");

-- CreateIndex
CREATE INDEX "optional_holiday_selections_employeeId_year_idx" ON "optional_holiday_selections"("employeeId", "year");

-- CreateIndex
CREATE INDEX "optional_holiday_selections_holidayId_idx" ON "optional_holiday_selections"("holidayId");

-- CreateIndex
CREATE UNIQUE INDEX "optional_holiday_selections_holidayId_employeeId_key" ON "optional_holiday_selections"("holidayId", "employeeId");

-- CreateIndex
CREATE INDEX "leave_encashments_employeeId_year_idx" ON "leave_encashments"("employeeId", "year");

-- CreateIndex
CREATE INDEX "leave_encashments_leaveTypeId_year_idx" ON "leave_encashments"("leaveTypeId", "year");

-- CreateIndex
CREATE INDEX "leave_encashments_status_requestedAt_idx" ON "leave_encashments"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "leave_encashments_approvedById_idx" ON "leave_encashments"("approvedById");

-- CreateIndex
CREATE INDEX "comp_offs_expiryDate_idx" ON "comp_offs"("expiryDate");

-- CreateIndex
CREATE INDEX "comp_offs_earnedOnHolidayId_idx" ON "comp_offs"("earnedOnHolidayId");

-- CreateIndex
CREATE INDEX "leave_requests_requestedByEmployeeId_idx" ON "leave_requests"("requestedByEmployeeId");

-- CreateIndex
CREATE INDEX "leave_requests_recurrenceGroupId_idx" ON "leave_requests"("recurrenceGroupId");

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_requestedByEmployeeId_fkey" FOREIGN KEY ("requestedByEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_approval_steps" ADD CONSTRAINT "leave_approval_steps_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "leave_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_approval_steps" ADD CONSTRAINT "leave_approval_steps_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_approval_steps" ADD CONSTRAINT "leave_approval_steps_delegatedFromId_fkey" FOREIGN KEY ("delegatedFromId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_ledger" ADD CONSTRAINT "leave_balance_ledger_leaveBalanceId_fkey" FOREIGN KEY ("leaveBalanceId") REFERENCES "leave_balances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "optional_holiday_selections" ADD CONSTRAINT "optional_holiday_selections_holidayId_fkey" FOREIGN KEY ("holidayId") REFERENCES "holidays"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "optional_holiday_selections" ADD CONSTRAINT "optional_holiday_selections_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comp_offs" ADD CONSTRAINT "comp_offs_earnedOnHolidayId_fkey" FOREIGN KEY ("earnedOnHolidayId") REFERENCES "holidays"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

