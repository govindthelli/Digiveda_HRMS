-- Deferred schema gap closure for modules:
--   compensatory-off, overtime, performance-reviews, interviews,
--   exit-interviews, recognition/rewards.
--
-- All new tenant/ownership columns are added NULLABLE and backfilled in-place so
-- existing create paths and tests keep working (mirrors the Candidate companyId
-- pattern). Partial UNIQUE indexes are added in raw SQL because Prisma has no
-- filtered-unique attribute.

-- =========================================================================
-- 1) CompOff: prevent duplicate comp-off accrual for the same employee/earned
--    date while a non-cancelled accrual already exists.
-- =========================================================================
-- Deduplicate any pre-existing offenders first so the unique index can be built.
-- Keep the earliest non-cancelled row per (employeeId, earnedDate); cancel the rest.
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "employeeId", "earnedDate"
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS rn
  FROM "comp_offs"
  WHERE "status" <> 'CANCELLED'
)
UPDATE "comp_offs" c
SET "status" = 'CANCELLED'
FROM ranked
WHERE c."id" = ranked."id" AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "comp_offs_employee_earnedDate_active_key"
  ON "comp_offs" ("employeeId", "earnedDate")
  WHERE "status" <> 'CANCELLED';

-- =========================================================================
-- 2) OvertimeRequest: prevent duplicate overtime requests for the same
--    employee/day while a non-cancelled request already exists.
-- =========================================================================
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "employeeId", "date"
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS rn
  FROM "overtime_requests"
  WHERE "status" <> 'CANCELLED'
)
UPDATE "overtime_requests" o
SET "status" = 'CANCELLED'
FROM ranked
WHERE o."id" = ranked."id" AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "overtime_requests_employee_date_active_key"
  ON "overtime_requests" ("employeeId", "date")
  WHERE "status" <> 'CANCELLED';

-- =========================================================================
-- 3) ReviewCycle: nullable companyId + FK + index, backfilled from the
--    company of the cycle's reviewed employees.
-- =========================================================================
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

-- Backfill: a cycle belongs to the (single) company of the employees it reviews.
UPDATE "review_cycles" rc
SET "companyId" = sub."companyId"
FROM (
  SELECT DISTINCT ON (pr."reviewCycleId")
    pr."reviewCycleId" AS cycle_id,
    e."companyId"      AS "companyId"
  FROM "performance_reviews" pr
  JOIN "employees" e ON e."id" = pr."employeeId"
  WHERE e."companyId" IS NOT NULL
  ORDER BY pr."reviewCycleId", pr."createdAt" ASC
) sub
WHERE rc."id" = sub.cycle_id AND rc."companyId" IS NULL;

ALTER TABLE "review_cycles"
  ADD CONSTRAINT "review_cycles_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "review_cycles_companyId_idx" ON "review_cycles" ("companyId");

-- =========================================================================
-- 6) PerformanceReview.managerId: make nullable to support reviews without an
--    assigned manager.
-- =========================================================================
ALTER TABLE "performance_reviews" ALTER COLUMN "managerId" DROP NOT NULL;

-- =========================================================================
-- 3) PerformanceReview: nullable companyId + FK + index, backfilled from the
--    reviewee employee's company.
-- =========================================================================
ALTER TABLE "performance_reviews" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

UPDATE "performance_reviews" pr
SET "companyId" = e."companyId"
FROM "employees" e
WHERE e."id" = pr."employeeId"
  AND pr."companyId" IS NULL
  AND e."companyId" IS NOT NULL;

ALTER TABLE "performance_reviews"
  ADD CONSTRAINT "performance_reviews_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "performance_reviews_companyId_idx"
  ON "performance_reviews" ("companyId");

-- =========================================================================
-- 4) Interview: nullable self-schedule token expiry.
-- =========================================================================
ALTER TABLE "interviews" ADD COLUMN IF NOT EXISTS "selfScheduleTokenExpiresAt" TIMESTAMP(3);

-- =========================================================================
-- 5) ExitInterview: nullable conductedById (the actor who conducted it).
-- =========================================================================
ALTER TABLE "exit_interviews" ADD COLUMN IF NOT EXISTS "conductedById" TEXT;

-- =========================================================================
-- 7) RewardPoint: double-refund guard. A redemption may be refunded at most
--    once. Scoped to the dedicated 'REFUND' type so it does not constrain the
--    legitimate repeated BONUS/EARNED rows other modules write for the same
--    referenceId.
-- =========================================================================
CREATE UNIQUE INDEX IF NOT EXISTS "reward_points_refund_referenceId_key"
  ON "reward_points" ("referenceId")
  WHERE "type" = 'REFUND' AND "referenceId" IS NOT NULL;
