-- ============================================================
-- PHASE 13 ENTERPRISE GAP CLOSURE
-- Adds missing domain models:
-- - Benefits Administration
-- - Succession Planning
-- - Compensation Planning
-- - Projects & Timesheets
-- - Communication Hub
-- ============================================================

-- CreateEnum
CREATE TYPE "BenefitCategory" AS ENUM ('INSURANCE', 'FLEXI_PAY', 'PERK', 'ESOP', 'RETIREMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "BenefitEnrollmentStatus" AS ENUM ('ENROLLED', 'OPTED_OUT', 'PENDING', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SuccessionReadiness" AS ENUM ('READY_0_3_MONTHS', 'READY_3_6_MONTHS', 'READY_6_12_MONTHS', 'READY_12_PLUS_MONTHS');

-- CreateEnum
CREATE TYPE "CompensationCycleStatus" AS ENUM ('DRAFT', 'OPEN', 'LOCKED', 'APPROVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ProjectLifecycleStatus" AS ENUM ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TimesheetEntryStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AnnouncementType" AS ENUM ('GENERAL', 'POLICY', 'EVENT', 'URGENT');

-- CreateEnum
CREATE TYPE "NewsletterStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'SENT', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ThreadVisibility" AS ENUM ('PRIVATE', 'TEAM', 'COMPANY');

-- CreateTable
CREATE TABLE "benefit_plans" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "category" "BenefitCategory" NOT NULL,
    "description" TEXT,
    "terms" JSONB,
    "provider" TEXT,
    "annualCost" DECIMAL(14,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "benefit_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "benefit_enrollments" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "benefitPlanId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" "BenefitEnrollmentStatus" NOT NULL DEFAULT 'PENDING',
    "startDate" DATE,
    "endDate" DATE,
    "meta" JSONB,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "benefit_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "succession_plans" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "incumbentEmployeeId" TEXT,
    "successors" JSONB,
    "readiness" "SuccessionReadiness" NOT NULL DEFAULT 'READY_6_12_MONTHS',
    "riskLevel" TEXT NOT NULL DEFAULT 'MEDIUM',
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "succession_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "career_path_plans" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "currentRole" TEXT NOT NULL,
    "targetRole" TEXT NOT NULL,
    "milestones" JSONB,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "targetDate" DATE,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "career_path_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_cycles" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cycleYear" INTEGER NOT NULL,
    "budget" DECIMAL(14,2) NOT NULL,
    "status" "CompensationCycleStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_benchmarks" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "level" TEXT,
    "marketMedian" DECIMAL(14,2),
    "marketP75" DECIMAL(14,2),
    "marketP90" DECIMAL(14,2),
    "source" TEXT,
    "effectiveDate" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compensation_benchmarks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "managerEmployeeId" TEXT,
    "startDate" DATE,
    "endDate" DATE,
    "budget" DECIMAL(14,2),
    "status" "ProjectLifecycleStatus" NOT NULL DEFAULT 'PLANNED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheet_entries" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "hours" DECIMAL(5,2) NOT NULL,
    "description" TEXT,
    "status" "TimesheetEntryStatus" NOT NULL DEFAULT 'DRAFT',
    "approverEmployeeId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timesheet_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "type" "AnnouncementType" NOT NULL DEFAULT 'GENERAL',
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "targetGroups" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "newsletters" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "status" "NewsletterStatus" NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "recipientGroups" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "newsletters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_threads" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "subject" TEXT,
    "visibility" "ThreadVisibility" NOT NULL DEFAULT 'PRIVATE',
    "participantEmployeeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "message_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "thread_messages" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "senderEmployeeId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "isEdited" BOOLEAN NOT NULL DEFAULT false,
    "editedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "thread_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "benefit_plans_companyId_code_key" ON "benefit_plans"("companyId", "code");
CREATE INDEX "benefit_plans_companyId_idx" ON "benefit_plans"("companyId");
CREATE INDEX "benefit_plans_category_idx" ON "benefit_plans"("category");
CREATE INDEX "benefit_plans_isActive_idx" ON "benefit_plans"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "benefit_enrollments_benefitPlanId_employeeId_key" ON "benefit_enrollments"("benefitPlanId", "employeeId");
CREATE INDEX "benefit_enrollments_companyId_idx" ON "benefit_enrollments"("companyId");
CREATE INDEX "benefit_enrollments_benefitPlanId_idx" ON "benefit_enrollments"("benefitPlanId");
CREATE INDEX "benefit_enrollments_employeeId_idx" ON "benefit_enrollments"("employeeId");
CREATE INDEX "benefit_enrollments_status_idx" ON "benefit_enrollments"("status");

-- CreateIndex
CREATE INDEX "succession_plans_companyId_idx" ON "succession_plans"("companyId");
CREATE INDEX "succession_plans_position_idx" ON "succession_plans"("position");
CREATE INDEX "succession_plans_isActive_idx" ON "succession_plans"("isActive");

-- CreateIndex
CREATE INDEX "career_path_plans_companyId_idx" ON "career_path_plans"("companyId");
CREATE INDEX "career_path_plans_employeeId_idx" ON "career_path_plans"("employeeId");
CREATE INDEX "career_path_plans_status_idx" ON "career_path_plans"("status");

-- CreateIndex
CREATE UNIQUE INDEX "compensation_cycles_companyId_name_cycleYear_key" ON "compensation_cycles"("companyId", "name", "cycleYear");
CREATE INDEX "compensation_cycles_companyId_idx" ON "compensation_cycles"("companyId");
CREATE INDEX "compensation_cycles_status_idx" ON "compensation_cycles"("status");

-- CreateIndex
CREATE INDEX "compensation_benchmarks_companyId_idx" ON "compensation_benchmarks"("companyId");
CREATE INDEX "compensation_benchmarks_role_location_idx" ON "compensation_benchmarks"("role", "location");
CREATE INDEX "compensation_benchmarks_effectiveDate_idx" ON "compensation_benchmarks"("effectiveDate");

-- CreateIndex
CREATE UNIQUE INDEX "projects_companyId_code_key" ON "projects"("companyId", "code");
CREATE INDEX "projects_companyId_idx" ON "projects"("companyId");
CREATE INDEX "projects_status_idx" ON "projects"("status");

-- CreateIndex
CREATE INDEX "timesheet_entries_companyId_idx" ON "timesheet_entries"("companyId");
CREATE INDEX "timesheet_entries_projectId_idx" ON "timesheet_entries"("projectId");
CREATE INDEX "timesheet_entries_employeeId_idx" ON "timesheet_entries"("employeeId");
CREATE INDEX "timesheet_entries_workDate_idx" ON "timesheet_entries"("workDate");
CREATE INDEX "timesheet_entries_status_idx" ON "timesheet_entries"("status");

-- CreateIndex
CREATE INDEX "announcements_companyId_idx" ON "announcements"("companyId");
CREATE INDEX "announcements_isPublished_idx" ON "announcements"("isPublished");
CREATE INDEX "announcements_type_idx" ON "announcements"("type");

-- CreateIndex
CREATE INDEX "newsletters_companyId_idx" ON "newsletters"("companyId");
CREATE INDEX "newsletters_status_idx" ON "newsletters"("status");

-- CreateIndex
CREATE INDEX "message_threads_companyId_idx" ON "message_threads"("companyId");
CREATE INDEX "message_threads_isArchived_idx" ON "message_threads"("isArchived");

-- CreateIndex
CREATE INDEX "thread_messages_threadId_idx" ON "thread_messages"("threadId");
CREATE INDEX "thread_messages_companyId_idx" ON "thread_messages"("companyId");
CREATE INDEX "thread_messages_senderEmployeeId_idx" ON "thread_messages"("senderEmployeeId");

-- AddForeignKey
ALTER TABLE "benefit_enrollments" ADD CONSTRAINT "benefit_enrollments_benefitPlanId_fkey" FOREIGN KEY ("benefitPlanId") REFERENCES "benefit_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "thread_messages" ADD CONSTRAINT "thread_messages_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "message_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
