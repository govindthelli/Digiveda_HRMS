-- Module 7 onboarding/offboarding gap closure:
-- Public pre-boarding portal tokens, explicit NDA/safety/welcome-kit/provisioning
-- workflow records, and persisted system-access provisioning requests.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PreBoardingPortalTokenStatus') THEN
    CREATE TYPE "PreBoardingPortalTokenStatus" AS ENUM ('ACTIVE', 'USED', 'REVOKED', 'EXPIRED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OnboardingNdaStatus') THEN
    CREATE TYPE "OnboardingNdaStatus" AS ENUM ('PENDING', 'SENT', 'ACCEPTED', 'DECLINED', 'WAIVED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'SafetyTrainingStatus') THEN
    CREATE TYPE "SafetyTrainingStatus" AS ENUM ('ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'WAIVED', 'EXPIRED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WelcomeKitStatus') THEN
    CREATE TYPE "WelcomeKitStatus" AS ENUM ('PENDING', 'PACKED', 'SHIPPED', 'DELIVERED', 'ACKNOWLEDGED', 'WAIVED', 'LOST');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProvisioningAccountType') THEN
    CREATE TYPE "ProvisioningAccountType" AS ENUM ('HRMS', 'EMAIL', 'SSO', 'VPN', 'LAPTOP', 'PRODUCTIVITY_SUITE', 'PAYROLL', 'LEARNING', 'CUSTOM');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProvisioningRequestStatus') THEN
    CREATE TYPE "ProvisioningRequestStatus" AS ENUM ('REQUESTED', 'IN_PROGRESS', 'PROVISIONED', 'FAILED', 'REVOKED', 'WAIVED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "pre_boarding_portal_tokens" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "status" "PreBoardingPortalTokenStatus" NOT NULL DEFAULT 'ACTIVE',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdById" TEXT,
  "lastAccessedAt" TIMESTAMP(3),
  "usedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pre_boarding_portal_tokens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "onboarding_nda_workflows" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "ndaVersion" TEXT,
  "documentUrl" TEXT,
  "status" "OnboardingNdaStatus" NOT NULL DEFAULT 'PENDING',
  "sentAt" TIMESTAMP(3),
  "acceptedAt" TIMESTAMP(3),
  "acceptedByName" TEXT,
  "acceptedByEmail" TEXT,
  "acceptanceIpAddress" TEXT,
  "acceptanceUserAgent" TEXT,
  "declinedAt" TIMESTAMP(3),
  "waivedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onboarding_nda_workflows_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "onboarding_safety_trainings" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "trainingCode" TEXT NOT NULL,
  "trainingName" TEXT NOT NULL,
  "provider" TEXT,
  "required" BOOLEAN NOT NULL DEFAULT true,
  "dueDate" TIMESTAMP(3),
  "status" "SafetyTrainingStatus" NOT NULL DEFAULT 'ASSIGNED',
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "score" INTEGER,
  "certificateUrl" TEXT,
  "completionMeta" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onboarding_safety_trainings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "onboarding_welcome_kits" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "kitCode" TEXT NOT NULL,
  "kitName" TEXT NOT NULL,
  "inventoryReference" TEXT,
  "status" "WelcomeKitStatus" NOT NULL DEFAULT 'PENDING',
  "carrier" TEXT,
  "trackingNumber" TEXT,
  "shippedAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "acknowledgedAt" TIMESTAMP(3),
  "acknowledgedByName" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onboarding_welcome_kits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "onboarding_provisioning_requests" (
  "id" TEXT NOT NULL,
  "onboardingId" TEXT NOT NULL,
  "accountType" "ProvisioningAccountType" NOT NULL,
  "systemName" TEXT NOT NULL,
  "accessLevel" TEXT,
  "externalRequestId" TEXT,
  "requestedById" TEXT,
  "status" "ProvisioningRequestStatus" NOT NULL DEFAULT 'REQUESTED',
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "provisionedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "automationPayload" JSONB,
  "automationResult" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onboarding_provisioning_requests_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pre_boarding_portal_tokens_onboardingId_fkey') THEN
    ALTER TABLE "pre_boarding_portal_tokens"
      ADD CONSTRAINT "pre_boarding_portal_tokens_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'onboarding_nda_workflows_onboardingId_fkey') THEN
    ALTER TABLE "onboarding_nda_workflows"
      ADD CONSTRAINT "onboarding_nda_workflows_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'onboarding_safety_trainings_onboardingId_fkey') THEN
    ALTER TABLE "onboarding_safety_trainings"
      ADD CONSTRAINT "onboarding_safety_trainings_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'onboarding_welcome_kits_onboardingId_fkey') THEN
    ALTER TABLE "onboarding_welcome_kits"
      ADD CONSTRAINT "onboarding_welcome_kits_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'onboarding_provisioning_requests_onboardingId_fkey') THEN
    ALTER TABLE "onboarding_provisioning_requests"
      ADD CONSTRAINT "onboarding_provisioning_requests_onboardingId_fkey"
      FOREIGN KEY ("onboardingId") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "pre_boarding_portal_tokens_tokenHash_key" ON "pre_boarding_portal_tokens"("tokenHash");
CREATE INDEX IF NOT EXISTS "pre_boarding_portal_tokens_onboardingId_status_idx" ON "pre_boarding_portal_tokens"("onboardingId", "status");
CREATE INDEX IF NOT EXISTS "pre_boarding_portal_tokens_expiresAt_idx" ON "pre_boarding_portal_tokens"("expiresAt");

CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_nda_workflows_onboardingId_key" ON "onboarding_nda_workflows"("onboardingId");
CREATE INDEX IF NOT EXISTS "onboarding_nda_workflows_status_idx" ON "onboarding_nda_workflows"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_safety_trainings_onboardingId_trainingCode_key" ON "onboarding_safety_trainings"("onboardingId", "trainingCode");
CREATE INDEX IF NOT EXISTS "onboarding_safety_trainings_onboardingId_status_idx" ON "onboarding_safety_trainings"("onboardingId", "status");
CREATE INDEX IF NOT EXISTS "onboarding_safety_trainings_dueDate_idx" ON "onboarding_safety_trainings"("dueDate");

CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_welcome_kits_onboardingId_kitCode_key" ON "onboarding_welcome_kits"("onboardingId", "kitCode");
CREATE INDEX IF NOT EXISTS "onboarding_welcome_kits_onboardingId_status_idx" ON "onboarding_welcome_kits"("onboardingId", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_provisioning_requests_onboardingId_accountType_systemName_key" ON "onboarding_provisioning_requests"("onboardingId", "accountType", "systemName");
CREATE INDEX IF NOT EXISTS "onboarding_provisioning_requests_onboardingId_status_idx" ON "onboarding_provisioning_requests"("onboardingId", "status");
CREATE INDEX IF NOT EXISTS "onboarding_provisioning_requests_accountType_idx" ON "onboarding_provisioning_requests"("accountType");
