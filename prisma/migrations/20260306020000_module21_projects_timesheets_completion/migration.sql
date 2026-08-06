-- CreateEnum
CREATE TYPE "ProjectTaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProjectTaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ProjectMilestoneStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'DELAYED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProjectResourceStatus" AS ENUM ('PLANNED', 'ACTIVE', 'RELEASED');

-- CreateEnum
CREATE TYPE "TimesheetEntryType" AS ENUM ('PROJECT', 'LEAVE', 'HOLIDAY', 'TRAINING', 'INTERNAL', 'OTHER');

-- CreateEnum
CREATE TYPE "TimesheetEntrySource" AS ENUM ('WEB', 'MOBILE', 'TIMER', 'IMPORT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TimesheetEntryStatus" ADD VALUE 'REVISION_REQUESTED';
ALTER TYPE "TimesheetEntryStatus" ADD VALUE 'LOCKED';

-- DropForeignKey
ALTER TABLE "timesheet_entries" DROP CONSTRAINT "timesheet_entries_projectId_fkey";

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "actualEndDate" DATE,
ADD COLUMN     "actualHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "actualStartDate" DATE,
ADD COLUMN     "billableHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "budgetUtilized" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "nonBillableHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "parentProjectId" TEXT,
ADD COLUMN     "plannedHours" DECIMAL(10,2),
ADD COLUMN     "progressPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "resourceUtilizationPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "timesheet_entries" ADD COLUMN     "entryType" "TimesheetEntryType" NOT NULL DEFAULT 'PROJECT',
ADD COLUMN     "isBillable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "isFavorite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isTimerGenerated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lockPeriodId" TEXT,
ADD COLUMN     "nonProjectTimeType" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "revisionReason" TEXT,
ADD COLUMN     "revisionRequestedAt" TIMESTAMP(3),
ADD COLUMN     "source" "TimesheetEntrySource" NOT NULL DEFAULT 'WEB',
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "taskId" TEXT,
ADD COLUMN     "timerSessionId" TEXT,
ALTER COLUMN "projectId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "project_tasks" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "parentTaskId" TEXT,
    "title" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "status" "ProjectTaskStatus" NOT NULL DEFAULT 'TODO',
    "priority" "ProjectTaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "startDate" DATE,
    "dueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "estimatedHours" DECIMAL(10,2),
    "loggedHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "progressPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "assigneeEmployeeId" TEXT,
    "isMilestone" BOOLEAN NOT NULL DEFAULT false,
    "isBillable" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_milestones" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "targetDate" DATE,
    "completedDate" TIMESTAMP(3),
    "status" "ProjectMilestoneStatus" NOT NULL DEFAULT 'PENDING',
    "progressPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "weight" DECIMAL(5,2) NOT NULL DEFAULT 1,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_resource_allocations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "roleName" TEXT,
    "allocationPercent" DECIMAL(5,2) NOT NULL DEFAULT 100,
    "plannedHours" DECIMAL(10,2),
    "actualHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "hourlyRate" DECIMAL(10,2),
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "status" "ProjectResourceStatus" NOT NULL DEFAULT 'PLANNED',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_resource_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_budget_allocations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "departmentId" TEXT,
    "allocatedAmount" DECIMAL(14,2) NOT NULL,
    "utilizedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_budget_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheet_timer_sessions" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT,
    "taskId" TEXT,
    "employeeId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "stoppedAt" TIMESTAMP(3),
    "durationHours" DECIMAL(8,2),
    "description" TEXT,
    "isBillable" BOOLEAN NOT NULL DEFAULT true,
    "source" "TimesheetEntrySource" NOT NULL DEFAULT 'WEB',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timesheet_timer_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheet_lock_periods" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "isLocked" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT,
    "lockedByEmployeeId" TEXT,
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timesheet_lock_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheet_favorites" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "projectId" TEXT,
    "taskId" TEXT,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "defaultHours" DECIMAL(5,2),
    "isBillable" BOOLEAN NOT NULL DEFAULT true,
    "entryType" "TimesheetEntryType" NOT NULL DEFAULT 'PROJECT',
    "nonProjectTimeType" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timesheet_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_tasks_companyId_idx" ON "project_tasks"("companyId");

-- CreateIndex
CREATE INDEX "project_tasks_projectId_idx" ON "project_tasks"("projectId");

-- CreateIndex
CREATE INDEX "project_tasks_parentTaskId_idx" ON "project_tasks"("parentTaskId");

-- CreateIndex
CREATE INDEX "project_tasks_status_idx" ON "project_tasks"("status");

-- CreateIndex
CREATE INDEX "project_tasks_assigneeEmployeeId_idx" ON "project_tasks"("assigneeEmployeeId");

-- CreateIndex
CREATE INDEX "project_tasks_dueDate_idx" ON "project_tasks"("dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "project_tasks_projectId_code_key" ON "project_tasks"("projectId", "code");

-- CreateIndex
CREATE INDEX "project_milestones_companyId_idx" ON "project_milestones"("companyId");

-- CreateIndex
CREATE INDEX "project_milestones_projectId_idx" ON "project_milestones"("projectId");

-- CreateIndex
CREATE INDEX "project_milestones_status_idx" ON "project_milestones"("status");

-- CreateIndex
CREATE INDEX "project_milestones_targetDate_idx" ON "project_milestones"("targetDate");

-- CreateIndex
CREATE INDEX "project_resource_allocations_companyId_idx" ON "project_resource_allocations"("companyId");

-- CreateIndex
CREATE INDEX "project_resource_allocations_projectId_idx" ON "project_resource_allocations"("projectId");

-- CreateIndex
CREATE INDEX "project_resource_allocations_employeeId_idx" ON "project_resource_allocations"("employeeId");

-- CreateIndex
CREATE INDEX "project_resource_allocations_status_idx" ON "project_resource_allocations"("status");

-- CreateIndex
CREATE INDEX "project_resource_allocations_startDate_idx" ON "project_resource_allocations"("startDate");

-- CreateIndex
CREATE INDEX "project_resource_allocations_endDate_idx" ON "project_resource_allocations"("endDate");

-- CreateIndex
CREATE INDEX "project_budget_allocations_companyId_idx" ON "project_budget_allocations"("companyId");

-- CreateIndex
CREATE INDEX "project_budget_allocations_projectId_idx" ON "project_budget_allocations"("projectId");

-- CreateIndex
CREATE INDEX "project_budget_allocations_category_idx" ON "project_budget_allocations"("category");

-- CreateIndex
CREATE INDEX "project_budget_allocations_departmentId_idx" ON "project_budget_allocations"("departmentId");

-- CreateIndex
CREATE INDEX "timesheet_timer_sessions_companyId_idx" ON "timesheet_timer_sessions"("companyId");

-- CreateIndex
CREATE INDEX "timesheet_timer_sessions_projectId_idx" ON "timesheet_timer_sessions"("projectId");

-- CreateIndex
CREATE INDEX "timesheet_timer_sessions_taskId_idx" ON "timesheet_timer_sessions"("taskId");

-- CreateIndex
CREATE INDEX "timesheet_timer_sessions_employeeId_idx" ON "timesheet_timer_sessions"("employeeId");

-- CreateIndex
CREATE INDEX "timesheet_timer_sessions_startedAt_idx" ON "timesheet_timer_sessions"("startedAt");

-- CreateIndex
CREATE INDEX "timesheet_timer_sessions_stoppedAt_idx" ON "timesheet_timer_sessions"("stoppedAt");

-- CreateIndex
CREATE INDEX "timesheet_lock_periods_companyId_idx" ON "timesheet_lock_periods"("companyId");

-- CreateIndex
CREATE INDEX "timesheet_lock_periods_isLocked_idx" ON "timesheet_lock_periods"("isLocked");

-- CreateIndex
CREATE INDEX "timesheet_lock_periods_periodStart_periodEnd_idx" ON "timesheet_lock_periods"("periodStart", "periodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "timesheet_lock_periods_companyId_periodStart_periodEnd_key" ON "timesheet_lock_periods"("companyId", "periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "timesheet_favorites_companyId_idx" ON "timesheet_favorites"("companyId");

-- CreateIndex
CREATE INDEX "timesheet_favorites_employeeId_idx" ON "timesheet_favorites"("employeeId");

-- CreateIndex
CREATE INDEX "timesheet_favorites_projectId_idx" ON "timesheet_favorites"("projectId");

-- CreateIndex
CREATE INDEX "timesheet_favorites_taskId_idx" ON "timesheet_favorites"("taskId");

-- CreateIndex
CREATE INDEX "timesheet_favorites_isActive_idx" ON "timesheet_favorites"("isActive");

-- CreateIndex
CREATE INDEX "projects_parentProjectId_idx" ON "projects"("parentProjectId");

-- CreateIndex
CREATE INDEX "projects_managerEmployeeId_idx" ON "projects"("managerEmployeeId");

-- CreateIndex
CREATE INDEX "timesheet_entries_taskId_idx" ON "timesheet_entries"("taskId");

-- CreateIndex
CREATE INDEX "timesheet_entries_entryType_idx" ON "timesheet_entries"("entryType");

-- CreateIndex
CREATE INDEX "timesheet_entries_isBillable_idx" ON "timesheet_entries"("isBillable");

-- CreateIndex
CREATE INDEX "timesheet_entries_source_idx" ON "timesheet_entries"("source");

-- CreateIndex
CREATE UNIQUE INDEX "timesheet_entries_timerSessionId_key" ON "timesheet_entries"("timerSessionId");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_parentProjectId_fkey" FOREIGN KEY ("parentProjectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_parentTaskId_fkey" FOREIGN KEY ("parentTaskId") REFERENCES "project_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_resource_allocations" ADD CONSTRAINT "project_resource_allocations_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_budget_allocations" ADD CONSTRAINT "project_budget_allocations_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "project_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_lockPeriodId_fkey" FOREIGN KEY ("lockPeriodId") REFERENCES "timesheet_lock_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_timerSessionId_fkey" FOREIGN KEY ("timerSessionId") REFERENCES "timesheet_timer_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_timer_sessions" ADD CONSTRAINT "timesheet_timer_sessions_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_timer_sessions" ADD CONSTRAINT "timesheet_timer_sessions_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "project_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_favorites" ADD CONSTRAINT "timesheet_favorites_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_favorites" ADD CONSTRAINT "timesheet_favorites_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "project_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

