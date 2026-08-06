-- Multi-country payroll tax: persist per-country tax breakdown on payslips.
-- For CUSTOM-regime (non-India) entities the breakdown holds the per-rule
-- statutory/withholding lines; NULL for India-regime payslips.
ALTER TABLE "payslips" ADD COLUMN "taxBreakdown" JSONB;
