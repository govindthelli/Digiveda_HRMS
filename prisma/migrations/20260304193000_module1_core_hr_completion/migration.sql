-- ============================================================
-- MODULE 1 CORE HR COMPLETION
-- Adds employment-depth fields, lifecycle workflows,
-- profile-change approvals, and directory privacy controls.
-- ============================================================

-- Create enums
DO $$
BEGIN
  CREATE TYPE "DataVerificationStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'VERIFIED', 'REJECTED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "CareerTrack" AS ENUM ('INDIVIDUAL_CONTRIBUTOR', 'MANAGEMENT', 'DUAL_TRACK');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "EmployeeDirectoryVisibility" AS ENUM ('COMPANY_VISIBLE', 'LIMITED', 'PRIVATE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "EmployeeLifecycleEventType" AS ENUM (
    'HIRING',
    'CONFIRMATION',
    'PROMOTION',
    'DEMOTION',
    'TRANSFER',
    'ROLE_CHANGE',
    'SALARY_REVISION',
    'REDESIGNATION',
    'SECONDMENT',
    'DEPUTATION',
    'LONG_LEAVE',
    'RETURN_FROM_LEAVE',
    'SUSPENSION',
    'REINSTATEMENT',
    'RESIGNATION',
    'TERMINATION',
    'RETIREMENT',
    'REHIRE'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "ApprovalWorkflowStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "EmployeeChangeRequestSection" AS ENUM (
    'PERSONAL_PROFILE',
    'EMPLOYMENT_DETAILS',
    'ADDRESS',
    'BANK_DETAILS',
    'DOCUMENTS',
    'FAMILY',
    'EDUCATION',
    'EXPERIENCE'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Alter employees for advanced employment and privacy controls
ALTER TABLE "employees"
  ADD COLUMN "subDepartment" TEXT,
  ADD COLUMN "businessUnit" TEXT,
  ADD COLUMN "workstationNumber" TEXT,
  ADD COLUMN "contractStartDate" TIMESTAMP(3),
  ADD COLUMN "contractEndDate" TIMESTAMP(3),
  ADD COLUMN "lastPromotionDate" TIMESTAMP(3),
  ADD COLUMN "lastIncrementDate" TIMESTAMP(3),
  ADD COLUMN "noticePeriodStartDate" TIMESTAMP(3),
  ADD COLUMN "secondaryManagerId" TEXT,
  ADD COLUMN "skipLevelManagerId" TEXT,
  ADD COLUMN "mentorId" TEXT,
  ADD COLUMN "hybridSchedule" JSONB,
  ADD COLUMN "remoteWorkAgreementAcceptedAt" TIMESTAMP(3),
  ADD COLUMN "flexibleHoursAgreement" JSONB,
  ADD COLUMN "payBand" TEXT,
  ADD COLUMN "careerTrack" "CareerTrack",
  ADD COLUMN "directoryVisibility" "EmployeeDirectoryVisibility" NOT NULL DEFAULT 'COMPANY_VISIBLE',
  ADD COLUMN "showEmailInDirectory" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showPhoneInDirectory" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showBirthdayInDirectory" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showWorkAnniversaryInDirectory" BOOLEAN NOT NULL DEFAULT true;

-- Alter education and experience for qualification/background verification depth
ALTER TABLE "employee_education"
  ADD COLUMN "qualificationType" TEXT,
  ADD COLUMN "verificationStatus" "DataVerificationStatus" NOT NULL DEFAULT 'PENDING';

ALTER TABLE "employee_experience"
  ADD COLUMN "referenceName" TEXT,
  ADD COLUMN "referenceContact" TEXT,
  ADD COLUMN "referenceEmail" TEXT,
  ADD COLUMN "backgroundVerificationStatus" "DataVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "experienceLetterPath" TEXT;

-- Create lifecycle events table
CREATE TABLE "employee_lifecycle_events" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "eventType" "EmployeeLifecycleEventType" NOT NULL,
  "effectiveDate" TIMESTAMP(3) NOT NULL,
  "reason" TEXT,
  "comments" TEXT,
  "requestedById" TEXT,
  "approvalStatus" "ApprovalWorkflowStatus" NOT NULL DEFAULT 'PENDING',
  "approverId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "rejectionReason" TEXT,
  "supportingDocuments" JSONB,
  "letterTemplateId" TEXT,
  "generatedLetterId" TEXT,
  "notificationRecipients" JSONB,
  "notificationSentAt" TIMESTAMP(3),
  "auditMetadata" JSONB,
  "appliedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "employee_lifecycle_events_pkey" PRIMARY KEY ("id")
);

-- Create profile change request table
CREATE TABLE "employee_profile_change_requests" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "section" "EmployeeChangeRequestSection" NOT NULL,
  "reason" TEXT,
  "comments" TEXT,
  "currentData" JSONB,
  "proposedData" JSONB NOT NULL,
  "supportingDocuments" JSONB,
  "status" "ApprovalWorkflowStatus" NOT NULL DEFAULT 'PENDING',
  "approverId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewComments" TEXT,
  "requestedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "employee_profile_change_requests_pkey" PRIMARY KEY ("id")
);

-- Employee indexes
CREATE INDEX "employees_secondaryManagerId_idx" ON "employees"("secondaryManagerId");
CREATE INDEX "employees_skipLevelManagerId_idx" ON "employees"("skipLevelManagerId");
CREATE INDEX "employees_mentorId_idx" ON "employees"("mentorId");
CREATE INDEX "employees_dateOfJoining_idx" ON "employees"("dateOfJoining");
CREATE INDEX "employees_directoryVisibility_idx" ON "employees"("directoryVisibility");

-- Lifecycle indexes
CREATE INDEX "employee_lifecycle_events_employeeId_idx" ON "employee_lifecycle_events"("employeeId");
CREATE INDEX "employee_lifecycle_events_eventType_idx" ON "employee_lifecycle_events"("eventType");
CREATE INDEX "employee_lifecycle_events_approvalStatus_idx" ON "employee_lifecycle_events"("approvalStatus");
CREATE INDEX "employee_lifecycle_events_effectiveDate_idx" ON "employee_lifecycle_events"("effectiveDate");
CREATE INDEX "employee_lifecycle_events_requestedById_idx" ON "employee_lifecycle_events"("requestedById");
CREATE INDEX "employee_lifecycle_events_approverId_idx" ON "employee_lifecycle_events"("approverId");

-- Profile change request indexes
CREATE INDEX "employee_profile_change_requests_employeeId_idx" ON "employee_profile_change_requests"("employeeId");
CREATE INDEX "employee_profile_change_requests_section_idx" ON "employee_profile_change_requests"("section");
CREATE INDEX "employee_profile_change_requests_status_idx" ON "employee_profile_change_requests"("status");
CREATE INDEX "employee_profile_change_requests_approverId_idx" ON "employee_profile_change_requests"("approverId");
CREATE INDEX "employee_profile_change_requests_requestedById_idx" ON "employee_profile_change_requests"("requestedById");

-- Foreign keys on employees
ALTER TABLE "employees"
  ADD CONSTRAINT "employees_secondaryManagerId_fkey"
  FOREIGN KEY ("secondaryManagerId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employees"
  ADD CONSTRAINT "employees_skipLevelManagerId_fkey"
  FOREIGN KEY ("skipLevelManagerId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employees"
  ADD CONSTRAINT "employees_mentorId_fkey"
  FOREIGN KEY ("mentorId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Foreign keys on lifecycle events
ALTER TABLE "employee_lifecycle_events"
  ADD CONSTRAINT "employee_lifecycle_events_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "employee_lifecycle_events"
  ADD CONSTRAINT "employee_lifecycle_events_requestedById_fkey"
  FOREIGN KEY ("requestedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_lifecycle_events"
  ADD CONSTRAINT "employee_lifecycle_events_approverId_fkey"
  FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_lifecycle_events"
  ADD CONSTRAINT "employee_lifecycle_events_letterTemplateId_fkey"
  FOREIGN KEY ("letterTemplateId") REFERENCES "letter_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_lifecycle_events"
  ADD CONSTRAINT "employee_lifecycle_events_generatedLetterId_fkey"
  FOREIGN KEY ("generatedLetterId") REFERENCES "generated_letters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Foreign keys on profile change requests
ALTER TABLE "employee_profile_change_requests"
  ADD CONSTRAINT "employee_profile_change_requests_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "employee_profile_change_requests"
  ADD CONSTRAINT "employee_profile_change_requests_approverId_fkey"
  FOREIGN KEY ("approverId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_profile_change_requests"
  ADD CONSTRAINT "employee_profile_change_requests_requestedById_fkey"
  FOREIGN KEY ("requestedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
