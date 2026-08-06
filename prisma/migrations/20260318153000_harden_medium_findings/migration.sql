ALTER TABLE "permissions"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "role_permissions"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "refresh_tokens"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "webhook_deliveries"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "api_key_usage_logs"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "career_portal_application_verifications" (
    "id" TEXT NOT NULL,
    "jobPostingId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "career_portal_application_verifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "career_portal_application_verifications_tokenHash_key"
ON "career_portal_application_verifications"("tokenHash");

CREATE INDEX "career_portal_application_verifications_jobPostingId_email_idx"
ON "career_portal_application_verifications"("jobPostingId", "email");

CREATE INDEX "career_portal_application_verifications_companyId_email_idx"
ON "career_portal_application_verifications"("companyId", "email");

CREATE INDEX "career_portal_application_verifications_expiresAt_idx"
ON "career_portal_application_verifications"("expiresAt");

CREATE INDEX "employee_addresses_verifiedBy_idx" ON "employee_addresses"("verifiedBy");
CREATE INDEX "employee_documents_verifiedBy_idx" ON "employee_documents"("verifiedBy");
CREATE INDEX "employee_bank_accounts_verifiedBy_idx" ON "employee_bank_accounts"("verifiedBy");
CREATE INDEX "candidate_assessments_evaluatorId_idx" ON "candidate_assessments"("evaluatorId");
CREATE INDEX "onboarding_escalations_escalatedToId_idx" ON "onboarding_escalations"("escalatedToId");
CREATE INDEX "onboarding_milestones_ownerId_idx" ON "onboarding_milestones"("ownerId");
CREATE INDEX "ideas_evaluatorId_idx" ON "ideas"("evaluatorId");
CREATE INDEX "shifts_shiftType_idx" ON "shifts"("shiftType");

ALTER TABLE "career_portal_application_verifications"
ADD CONSTRAINT "career_portal_application_verifications_jobPostingId_fkey"
FOREIGN KEY ("jobPostingId") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "career_portal_application_verifications"
ADD CONSTRAINT "career_portal_application_verifications_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "employee_addresses"
ADD CONSTRAINT "employee_addresses_verifiedBy_fkey"
FOREIGN KEY ("verifiedBy") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_documents"
ADD CONSTRAINT "employee_documents_verifiedBy_fkey"
FOREIGN KEY ("verifiedBy") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "employee_bank_accounts"
ADD CONSTRAINT "employee_bank_accounts_verifiedBy_fkey"
FOREIGN KEY ("verifiedBy") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "candidate_assessments"
ADD CONSTRAINT "candidate_assessments_evaluatorId_fkey"
FOREIGN KEY ("evaluatorId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "onboarding_escalations"
ADD CONSTRAINT "onboarding_escalations_escalatedToId_fkey"
FOREIGN KEY ("escalatedToId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "onboarding_milestones"
ADD CONSTRAINT "onboarding_milestones_ownerId_fkey"
FOREIGN KEY ("ownerId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ideas"
ADD CONSTRAINT "ideas_evaluatorId_fkey"
FOREIGN KEY ("evaluatorId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
