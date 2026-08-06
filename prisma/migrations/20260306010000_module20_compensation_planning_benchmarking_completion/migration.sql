-- CreateEnum
CREATE TYPE "CompensationPlanningType" AS ENUM ('ANNUAL_MERIT_INCREASE', 'PROMOTION_BUDGET', 'BONUS_PLANNING', 'EQUITY_PLANNING');

-- CreateEnum
CREATE TYPE "CompensationRecommendationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'CALIBRATED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CompensationApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "CompensationWhatIfStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "MarketDataProviderType" AS ENUM ('MANUAL_UPLOAD', 'API_INTEGRATION', 'FILE_IMPORT', 'THIRD_PARTY_FEED');

-- CreateEnum
CREATE TYPE "MarketDataSyncStatus" AS ENUM ('STARTED', 'COMPLETED', 'FAILED');

-- AlterTable
ALTER TABLE "compensation_benchmarks" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'INR',
ADD COLUMN     "externalJobCode" TEXT,
ADD COLUMN     "externalJobTitle" TEXT,
ADD COLUMN     "marketP25" DECIMAL(14,2),
ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "providerId" TEXT,
ADD COLUMN     "sourceType" "MarketDataProviderType";

-- AlterTable
ALTER TABLE "compensation_cycles" ADD COLUMN     "approvalCompletedAt" TIMESTAMP(3),
ADD COLUMN     "bonusBudget" DECIMAL(14,2),
ADD COLUMN     "budgetAllocated" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "budgetUtilized" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "calibrationCompletedAt" TIMESTAMP(3),
ADD COLUMN     "configuration" JSONB,
ADD COLUMN     "equityBudget" DECIMAL(14,2),
ADD COLUMN     "meritBudget" DECIMAL(14,2),
ADD COLUMN     "planningTypes" "CompensationPlanningType"[] DEFAULT ARRAY[]::"CompensationPlanningType"[],
ADD COLUMN     "promotionBudget" DECIMAL(14,2);

-- CreateTable
CREATE TABLE "compensation_budget_allocations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "planType" "CompensationPlanningType" NOT NULL,
    "departmentId" TEXT,
    "locationId" TEXT,
    "allocatedAmount" DECIMAL(14,2) NOT NULL,
    "utilizedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "allocationNotes" TEXT,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_budget_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_recommendations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "managerEmployeeId" TEXT,
    "planType" "CompensationPlanningType" NOT NULL,
    "currentAnnualCtc" DECIMAL(14,2),
    "recommendedAnnualCtc" DECIMAL(14,2),
    "recommendedIncreasePercent" DECIMAL(5,2),
    "recommendedIncreaseAmount" DECIMAL(14,2),
    "recommendedBonusAmount" DECIMAL(14,2),
    "recommendedEquityValue" DECIMAL(14,2),
    "rationale" TEXT,
    "status" "CompensationRecommendationStatus" NOT NULL DEFAULT 'DRAFT',
    "calibrationNotes" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_calibrations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "recommendationId" TEXT NOT NULL,
    "calibratedByEmployeeId" TEXT,
    "previousRecommendedAmount" DECIMAL(14,2),
    "calibratedAmount" DECIMAL(14,2),
    "previousBonusAmount" DECIMAL(14,2),
    "calibratedBonusAmount" DECIMAL(14,2),
    "previousEquityValue" DECIMAL(14,2),
    "calibratedEquityValue" DECIMAL(14,2),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_calibrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_approval_steps" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "recommendationId" TEXT NOT NULL,
    "approvalLevel" INTEGER NOT NULL,
    "approverEmployeeId" TEXT NOT NULL,
    "delegatedFromEmployeeId" TEXT,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "status" "CompensationApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "actedAt" TIMESTAMP(3),
    "comments" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_what_if_scenarios" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "CompensationWhatIfStatus" NOT NULL DEFAULT 'DRAFT',
    "assumptions" JSONB NOT NULL,
    "results" JSONB,
    "projectedBudget" DECIMAL(14,2),
    "projectedBudgetDelta" DECIMAL(14,2),
    "projectedAverageIncreasePct" DECIMAL(5,2),
    "projectedPayEquityGapPct" DECIMAL(5,2),
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_what_if_scenarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_market_data_providers" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "providerType" "MarketDataProviderType" NOT NULL,
    "apiEndpoint" TEXT,
    "authConfig" JSONB,
    "mappingConfig" JSONB,
    "lastSyncAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_market_data_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_market_data_sync_logs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "status" "MarketDataSyncStatus" NOT NULL,
    "recordsProcessed" INTEGER NOT NULL DEFAULT 0,
    "recordsImported" INTEGER NOT NULL DEFAULT 0,
    "recordsFailed" INTEGER NOT NULL DEFAULT 0,
    "details" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "compensation_market_data_sync_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_job_matches" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "benchmarkId" TEXT NOT NULL,
    "designationId" TEXT,
    "gradeId" TEXT,
    "departmentId" TEXT,
    "locationId" TEXT,
    "internalRole" TEXT NOT NULL,
    "externalRole" TEXT NOT NULL,
    "matchScore" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_job_matches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "compensation_budget_allocations_companyId_idx" ON "compensation_budget_allocations"("companyId");

-- CreateIndex
CREATE INDEX "compensation_budget_allocations_cycleId_idx" ON "compensation_budget_allocations"("cycleId");

-- CreateIndex
CREATE INDEX "compensation_budget_allocations_planType_idx" ON "compensation_budget_allocations"("planType");

-- CreateIndex
CREATE INDEX "compensation_budget_allocations_departmentId_idx" ON "compensation_budget_allocations"("departmentId");

-- CreateIndex
CREATE INDEX "compensation_budget_allocations_locationId_idx" ON "compensation_budget_allocations"("locationId");

-- CreateIndex
CREATE INDEX "compensation_recommendations_companyId_idx" ON "compensation_recommendations"("companyId");

-- CreateIndex
CREATE INDEX "compensation_recommendations_cycleId_idx" ON "compensation_recommendations"("cycleId");

-- CreateIndex
CREATE INDEX "compensation_recommendations_employeeId_idx" ON "compensation_recommendations"("employeeId");

-- CreateIndex
CREATE INDEX "compensation_recommendations_managerEmployeeId_idx" ON "compensation_recommendations"("managerEmployeeId");

-- CreateIndex
CREATE INDEX "compensation_recommendations_status_idx" ON "compensation_recommendations"("status");

-- CreateIndex
CREATE UNIQUE INDEX "compensation_recommendations_cycleId_employeeId_planType_key" ON "compensation_recommendations"("cycleId", "employeeId", "planType");

-- CreateIndex
CREATE INDEX "compensation_calibrations_companyId_idx" ON "compensation_calibrations"("companyId");

-- CreateIndex
CREATE INDEX "compensation_calibrations_cycleId_idx" ON "compensation_calibrations"("cycleId");

-- CreateIndex
CREATE INDEX "compensation_calibrations_recommendationId_idx" ON "compensation_calibrations"("recommendationId");

-- CreateIndex
CREATE INDEX "compensation_approval_steps_companyId_idx" ON "compensation_approval_steps"("companyId");

-- CreateIndex
CREATE INDEX "compensation_approval_steps_cycleId_idx" ON "compensation_approval_steps"("cycleId");

-- CreateIndex
CREATE INDEX "compensation_approval_steps_recommendationId_idx" ON "compensation_approval_steps"("recommendationId");

-- CreateIndex
CREATE INDEX "compensation_approval_steps_approverEmployeeId_idx" ON "compensation_approval_steps"("approverEmployeeId");

-- CreateIndex
CREATE INDEX "compensation_approval_steps_status_idx" ON "compensation_approval_steps"("status");

-- CreateIndex
CREATE UNIQUE INDEX "compensation_approval_steps_recommendationId_approvalLevel_key" ON "compensation_approval_steps"("recommendationId", "approvalLevel");

-- CreateIndex
CREATE INDEX "compensation_what_if_scenarios_companyId_idx" ON "compensation_what_if_scenarios"("companyId");

-- CreateIndex
CREATE INDEX "compensation_what_if_scenarios_cycleId_idx" ON "compensation_what_if_scenarios"("cycleId");

-- CreateIndex
CREATE INDEX "compensation_what_if_scenarios_status_idx" ON "compensation_what_if_scenarios"("status");

-- CreateIndex
CREATE UNIQUE INDEX "compensation_what_if_scenarios_cycleId_name_key" ON "compensation_what_if_scenarios"("cycleId", "name");

-- CreateIndex
CREATE INDEX "compensation_market_data_providers_companyId_idx" ON "compensation_market_data_providers"("companyId");

-- CreateIndex
CREATE INDEX "compensation_market_data_providers_providerType_idx" ON "compensation_market_data_providers"("providerType");

-- CreateIndex
CREATE INDEX "compensation_market_data_providers_isActive_idx" ON "compensation_market_data_providers"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "compensation_market_data_providers_companyId_name_key" ON "compensation_market_data_providers"("companyId", "name");

-- CreateIndex
CREATE INDEX "compensation_market_data_sync_logs_companyId_idx" ON "compensation_market_data_sync_logs"("companyId");

-- CreateIndex
CREATE INDEX "compensation_market_data_sync_logs_providerId_idx" ON "compensation_market_data_sync_logs"("providerId");

-- CreateIndex
CREATE INDEX "compensation_market_data_sync_logs_status_idx" ON "compensation_market_data_sync_logs"("status");

-- CreateIndex
CREATE INDEX "compensation_market_data_sync_logs_startedAt_idx" ON "compensation_market_data_sync_logs"("startedAt");

-- CreateIndex
CREATE INDEX "compensation_job_matches_companyId_idx" ON "compensation_job_matches"("companyId");

-- CreateIndex
CREATE INDEX "compensation_job_matches_benchmarkId_idx" ON "compensation_job_matches"("benchmarkId");

-- CreateIndex
CREATE INDEX "compensation_job_matches_designationId_idx" ON "compensation_job_matches"("designationId");

-- CreateIndex
CREATE INDEX "compensation_job_matches_gradeId_idx" ON "compensation_job_matches"("gradeId");

-- CreateIndex
CREATE INDEX "compensation_job_matches_departmentId_idx" ON "compensation_job_matches"("departmentId");

-- CreateIndex
CREATE INDEX "compensation_job_matches_locationId_idx" ON "compensation_job_matches"("locationId");

-- CreateIndex
CREATE INDEX "compensation_job_matches_isActive_idx" ON "compensation_job_matches"("isActive");

-- CreateIndex
CREATE INDEX "compensation_benchmarks_companyId_role_location_level_idx" ON "compensation_benchmarks"("companyId", "role", "location", "level");

-- CreateIndex
CREATE INDEX "compensation_benchmarks_providerId_idx" ON "compensation_benchmarks"("providerId");

-- CreateIndex
CREATE INDEX "compensation_cycles_cycleYear_idx" ON "compensation_cycles"("cycleYear");

-- AddForeignKey
ALTER TABLE "compensation_benchmarks" ADD CONSTRAINT "compensation_benchmarks_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "compensation_market_data_providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_budget_allocations" ADD CONSTRAINT "compensation_budget_allocations_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "compensation_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_recommendations" ADD CONSTRAINT "compensation_recommendations_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "compensation_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_calibrations" ADD CONSTRAINT "compensation_calibrations_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "compensation_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_calibrations" ADD CONSTRAINT "compensation_calibrations_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "compensation_recommendations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_approval_steps" ADD CONSTRAINT "compensation_approval_steps_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "compensation_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_approval_steps" ADD CONSTRAINT "compensation_approval_steps_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "compensation_recommendations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_what_if_scenarios" ADD CONSTRAINT "compensation_what_if_scenarios_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "compensation_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_market_data_sync_logs" ADD CONSTRAINT "compensation_market_data_sync_logs_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "compensation_market_data_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_job_matches" ADD CONSTRAINT "compensation_job_matches_benchmarkId_fkey" FOREIGN KEY ("benchmarkId") REFERENCES "compensation_benchmarks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

