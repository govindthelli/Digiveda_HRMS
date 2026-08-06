-- Convert the only remaining money-adjacent Float to Decimal to match the
-- codebase money standard and avoid binary rounding error. (F345)
-- Uses the same safe ROUND-based USING pattern as migration 20260316103000.
ALTER TABLE "performance_reviews"
  ALTER COLUMN "salaryIncreaseRecommendation" TYPE DECIMAL(12, 2)
  USING CASE
    WHEN "salaryIncreaseRecommendation" IS NULL THEN NULL
    ELSE ROUND("salaryIncreaseRecommendation"::numeric, 2)
  END;
