-- Module 11 (Benefits Administration) gap closure:
-- Adds PF opening balance + declared EPF interest rate to retirement profiles so the
-- PF summary can project accrued interest and a running balance. Additive and idempotent.

ALTER TABLE "retirement_benefit_profiles"
  ADD COLUMN IF NOT EXISTS "pfOpeningBalance" DECIMAL(14, 2),
  ADD COLUMN IF NOT EXISTS "pfInterestRatePercent" DECIMAL(5, 2);

-- E-cards can now be server-rendered (PDF) without an externally supplied download URL.
ALTER TABLE "insurance_ecards"
  ALTER COLUMN "downloadUrl" DROP NOT NULL;
