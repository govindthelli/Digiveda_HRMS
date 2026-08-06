-- ============================================================
-- LETTER TEMPLATES FOUNDATION (pre-module1 backfill)
-- Fixes shadow DB replay by creating objects referenced by
-- 20260304193000_module1_core_hr_completion.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema() AND t.typname = 'LetterType'
  ) THEN
    CREATE TYPE "LetterType" AS ENUM (
      'OFFER_LETTER',
      'APPOINTMENT_LETTER',
      'CONFIRMATION_LETTER',
      'PROMOTION_LETTER',
      'TRANSFER_LETTER',
      'SALARY_REVISION',
      'WARNING_LETTER',
      'TERMINATION_LETTER',
      'EXPERIENCE_LETTER',
      'RELIEVING_LETTER',
      'SALARY_CERTIFICATE',
      'EMPLOYMENT_VERIFICATION',
      'ADDRESS_PROOF',
      'VISA_LETTER',
      'NOC',
      'CUSTOM'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "letter_templates" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "letterType" "LetterType" NOT NULL,
  "description" TEXT,
  "subject" TEXT,
  "bodyTemplate" TEXT NOT NULL,
  "headerHtml" TEXT,
  "footerHtml" TEXT,
  "placeholders" JSONB,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "requiresSignature" BOOLEAN NOT NULL DEFAULT true,
  "signatoryRole" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "letter_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "generated_letters" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "templateId" TEXT NOT NULL,
  "letterType" "LetterType" NOT NULL,
  "subject" TEXT,
  "bodyHtml" TEXT NOT NULL,
  "effectiveDate" DATE,
  "pdfUrl" TEXT,
  "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "isDelivered" BOOLEAN NOT NULL DEFAULT false,
  "deliveredAt" TIMESTAMP(3),
  "deliveryMode" TEXT,
  "isSigned" BOOLEAN NOT NULL DEFAULT false,
  "signedById" TEXT,
  "signedAt" TIMESTAMP(3),
  "digitalSignature" TEXT,
  "generatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "generated_letters_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "generated_letters_employeeId_idx" ON "generated_letters"("employeeId");
CREATE INDEX IF NOT EXISTS "generated_letters_letterType_idx" ON "generated_letters"("letterType");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'generated_letters_employeeId_fkey'
  ) THEN
    ALTER TABLE "generated_letters"
      ADD CONSTRAINT "generated_letters_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'generated_letters_templateId_fkey'
  ) THEN
    ALTER TABLE "generated_letters"
      ADD CONSTRAINT "generated_letters_templateId_fkey"
      FOREIGN KEY ("templateId") REFERENCES "letter_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
