-- Idempotent backdated arrears: settled key stored separately from payslip label.
ALTER TABLE "payslip_items" ADD COLUMN IF NOT EXISTS "arrearsSettledKey" TEXT;