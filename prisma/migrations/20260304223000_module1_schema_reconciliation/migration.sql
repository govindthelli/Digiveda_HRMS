-- ============================================================
-- MODULE 1 SCHEMA RECONCILIATION
-- Ensures legacy databases have all Module 1 Core HR objects
-- required by current Prisma schema and services.
-- ============================================================

-- Ensure required enums exist
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'DataVerificationStatus'
  ) THEN
    CREATE TYPE "DataVerificationStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'VERIFIED', 'REJECTED');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'EmployeeVerificationType'
  ) THEN
    CREATE TYPE "EmployeeVerificationType" AS ENUM (
      'FACE_MATCH',
      'AADHAR_UIDAI',
      'BANK_ACCOUNT',
      'ADDRESS',
      'PAN_VERIFICATION'
    );
  END IF;
END $$;

DO $$
BEGIN
  ALTER TYPE "EmployeeVerificationType" ADD VALUE IF NOT EXISTS 'FACE_MATCH';
  ALTER TYPE "EmployeeVerificationType" ADD VALUE IF NOT EXISTS 'AADHAR_UIDAI';
  ALTER TYPE "EmployeeVerificationType" ADD VALUE IF NOT EXISTS 'BANK_ACCOUNT';
  ALTER TYPE "EmployeeVerificationType" ADD VALUE IF NOT EXISTS 'ADDRESS';
  ALTER TYPE "EmployeeVerificationType" ADD VALUE IF NOT EXISTS 'PAN_VERIFICATION';
EXCEPTION
  WHEN undefined_object THEN NULL;
END $$;

-- Employees: missing identity/profile verification fields from Module 1
ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "secondaryEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "citizenship" TEXT,
  ADD COLUMN IF NOT EXISTS "visaStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "visaExpiryDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "socialProfiles" JSONB,
  ADD COLUMN IF NOT EXISTS "languagesKnown" JSONB,
  ADD COLUMN IF NOT EXISTS "emergencyContactName" TEXT,
  ADD COLUMN IF NOT EXISTS "emergencyContactNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "emergencyContactRelation" TEXT,
  ADD COLUMN IF NOT EXISTS "profileVerificationStatus" "DataVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "profileVerifiedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "profileVerificationScore" DECIMAL(5,2),
  ADD COLUMN IF NOT EXISTS "profileVerificationNotes" TEXT;

-- Employee addresses: verification + geo metadata
ALTER TABLE "employee_addresses"
  ADD COLUMN IF NOT EXISTS "latitude" DECIMAL(10,7),
  ADD COLUMN IF NOT EXISTS "longitude" DECIMAL(10,7),
  ADD COLUMN IF NOT EXISTS "verificationStatus" "DataVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "verifiedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "changeReason" TEXT;

-- Employee documents: verification audit and expiry alert controls
ALTER TABLE "employee_documents"
  ADD COLUMN IF NOT EXISTS "verificationStatus" "DataVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "verificationSource" TEXT,
  ADD COLUMN IF NOT EXISTS "verificationReference" TEXT,
  ADD COLUMN IF NOT EXISTS "verificationRemarks" TEXT,
  ADD COLUMN IF NOT EXISTS "expiryAlertEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "lastExpiryAlertSentAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "documentMetadata" JSONB;

-- Employee bank accounts: international + verification metadata
ALTER TABLE "employee_bank_accounts"
  ADD COLUMN IF NOT EXISTS "swiftCode" TEXT,
  ADD COLUMN IF NOT EXISTS "iban" TEXT,
  ADD COLUMN IF NOT EXISTS "bankCountry" TEXT,
  ADD COLUMN IF NOT EXISTS "verificationStatus" "DataVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "verifiedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "verificationRef" TEXT;

-- Employee address change history table
CREATE TABLE IF NOT EXISTS "employee_address_changes" (
  "id" TEXT NOT NULL,
  "addressId" TEXT NOT NULL,
  "changedBy" TEXT,
  "changeReason" TEXT,
  "previousData" JSONB,
  "updatedData" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "employee_address_changes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "employee_address_changes_addressId_idx" ON "employee_address_changes"("addressId");
CREATE INDEX IF NOT EXISTS "employee_address_changes_createdAt_idx" ON "employee_address_changes"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'employee_address_changes_addressId_fkey'
  ) THEN
    ALTER TABLE "employee_address_changes"
      ADD CONSTRAINT "employee_address_changes_addressId_fkey"
      FOREIGN KEY ("addressId") REFERENCES "employee_addresses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Employee verification events table
CREATE TABLE IF NOT EXISTS "employee_verification_events" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "verificationType" "EmployeeVerificationType" NOT NULL,
  "status" "DataVerificationStatus" NOT NULL DEFAULT 'PENDING',
  "score" DECIMAL(5,2),
  "referenceId" TEXT,
  "notes" TEXT,
  "payload" JSONB,
  "verifiedBy" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "employee_verification_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "employee_verification_events_employeeId_verificationType_idx"
  ON "employee_verification_events"("employeeId", "verificationType");
CREATE INDEX IF NOT EXISTS "employee_verification_events_status_idx"
  ON "employee_verification_events"("status");
CREATE INDEX IF NOT EXISTS "employee_verification_events_createdAt_idx"
  ON "employee_verification_events"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'employee_verification_events_employeeId_fkey'
  ) THEN
    ALTER TABLE "employee_verification_events"
      ADD CONSTRAINT "employee_verification_events_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;