-- F226: systemic tenant-isolation defense-in-depth.
-- Bring the confidential, relation-scoped performance / feedback models under
-- DB-level tenant scoping. Each gets a NULLABLE companyId (safe backfill), an FK to
-- companies (cascade on company delete), an index, and is backfilled from the
-- owning / subject employee's company (transitively for the 360 cycle/response and
-- the talent calibration session). Finally each table gets the standard tenant
-- Row-Level Security policy (mirrors 20260613000000_candidate_tenant_scoping /
-- 20260313013000_enable_postgres_tenant_rls).
--
-- companyId is intentionally NULLABLE: legacy rows that cannot be resolved to a
-- company (e.g. an orphaned 360 cycle with no requests) stay NULL and are visible
-- only under tenant bypass. New rows get companyId injected from request context by
-- the Prisma tenant-isolation middleware.
--
-- Tables (real @@map names):
--   Goal                       -> "goals"                       (via employeeId)
--   Feedback                   -> "feedback"                    (via toEmployeeId)
--   OneOnOneMeeting            -> "one_on_one_meetings"         (via employeeId)
--   PIP                        -> "pips"                        (via employeeId)
--   ThreeSixtyFeedbackCycle    -> "360_feedback_cycles"         (via requests -> subjectEmployeeId)
--   ThreeSixtyFeedbackRequest  -> "360_feedback_requests"       (via subjectEmployeeId)
--   ThreeSixtyFeedbackResponse -> "360_feedback_responses"      (via request -> subjectEmployeeId)
--   TalentMatrixEntry          -> "talent_matrix_entries"       (via employeeId)
--   TalentCalibrationSession   -> "talent_calibration_sessions" (via entries -> employeeId)

-- ===========================================================================
-- 1) ADD COLUMNS (nullable)
-- ===========================================================================
ALTER TABLE "goals"                       ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "feedback"                     ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "one_on_one_meetings"          ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "pips"                         ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "360_feedback_cycles"          ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "360_feedback_requests"        ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "360_feedback_responses"       ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "talent_matrix_entries"        ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "talent_calibration_sessions"  ADD COLUMN IF NOT EXISTS "companyId" TEXT;

-- ===========================================================================
-- 2) BACKFILL companyId via each model's relation to employees
-- ===========================================================================

-- Goal -> employee
UPDATE "goals" g
SET "companyId" = e."companyId"
FROM "employees" e
WHERE e."id" = g."employeeId" AND g."companyId" IS NULL;

-- Feedback -> recipient (toEmployee)
UPDATE "feedback" f
SET "companyId" = e."companyId"
FROM "employees" e
WHERE e."id" = f."toEmployeeId" AND f."companyId" IS NULL;

-- OneOnOneMeeting -> employee
UPDATE "one_on_one_meetings" m
SET "companyId" = e."companyId"
FROM "employees" e
WHERE e."id" = m."employeeId" AND m."companyId" IS NULL;

-- PIP -> employee
UPDATE "pips" p
SET "companyId" = e."companyId"
FROM "employees" e
WHERE e."id" = p."employeeId" AND p."companyId" IS NULL;

-- ThreeSixtyFeedbackRequest -> subject employee
UPDATE "360_feedback_requests" r
SET "companyId" = e."companyId"
FROM "employees" e
WHERE e."id" = r."subjectEmployeeId" AND r."companyId" IS NULL;

-- ThreeSixtyFeedbackCycle -> (transitively) any of its requests' subject employee.
-- Pick a deterministic company from the cycle's requests.
UPDATE "360_feedback_cycles" c
SET "companyId" = sub."companyId"
FROM (
  SELECT DISTINCT ON (r."cycleId") r."cycleId" AS cid, e."companyId" AS "companyId"
  FROM "360_feedback_requests" r
  JOIN "employees" e ON e."id" = r."subjectEmployeeId"
  WHERE e."companyId" IS NOT NULL
  ORDER BY r."cycleId", r."createdAt" ASC
) sub
WHERE c."id" = sub.cid AND c."companyId" IS NULL;

-- ThreeSixtyFeedbackResponse -> (transitively) parent request's subject employee.
UPDATE "360_feedback_responses" resp
SET "companyId" = r."companyId"
FROM "360_feedback_requests" r
WHERE r."id" = resp."requestId" AND r."companyId" IS NOT NULL AND resp."companyId" IS NULL;

-- TalentMatrixEntry -> employee
UPDATE "talent_matrix_entries" t
SET "companyId" = e."companyId"
FROM "employees" e
WHERE e."id" = t."employeeId" AND t."companyId" IS NULL;

-- TalentCalibrationSession -> (transitively) any of its entries' employee.
UPDATE "talent_calibration_sessions" s
SET "companyId" = sub."companyId"
FROM (
  SELECT DISTINCT ON (t."calibrationSessionId") t."calibrationSessionId" AS sid, e."companyId" AS "companyId"
  FROM "talent_matrix_entries" t
  JOIN "employees" e ON e."id" = t."employeeId"
  WHERE t."calibrationSessionId" IS NOT NULL AND e."companyId" IS NOT NULL
  ORDER BY t."calibrationSessionId", t."createdAt" ASC
) sub
WHERE s."id" = sub.sid AND s."companyId" IS NULL;

-- ===========================================================================
-- 3) FOREIGN KEYS (cascade on company delete) + INDEXES
-- ===========================================================================
ALTER TABLE "goals"
  ADD CONSTRAINT "goals_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "goals_companyId_idx" ON "goals"("companyId");

ALTER TABLE "feedback"
  ADD CONSTRAINT "feedback_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "feedback_companyId_idx" ON "feedback"("companyId");

ALTER TABLE "one_on_one_meetings"
  ADD CONSTRAINT "one_on_one_meetings_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "one_on_one_meetings_companyId_idx" ON "one_on_one_meetings"("companyId");

ALTER TABLE "pips"
  ADD CONSTRAINT "pips_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "pips_companyId_idx" ON "pips"("companyId");

ALTER TABLE "360_feedback_cycles"
  ADD CONSTRAINT "360_feedback_cycles_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "360_feedback_cycles_companyId_idx" ON "360_feedback_cycles"("companyId");

ALTER TABLE "360_feedback_requests"
  ADD CONSTRAINT "360_feedback_requests_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "360_feedback_requests_companyId_idx" ON "360_feedback_requests"("companyId");

ALTER TABLE "360_feedback_responses"
  ADD CONSTRAINT "360_feedback_responses_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "360_feedback_responses_companyId_idx" ON "360_feedback_responses"("companyId");

ALTER TABLE "talent_matrix_entries"
  ADD CONSTRAINT "talent_matrix_entries_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "talent_matrix_entries_companyId_idx" ON "talent_matrix_entries"("companyId");

ALTER TABLE "talent_calibration_sessions"
  ADD CONSTRAINT "talent_calibration_sessions_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "talent_calibration_sessions_companyId_idx" ON "talent_calibration_sessions"("companyId");

-- ===========================================================================
-- 4) ENABLE + FORCE ROW LEVEL SECURITY with the standard tenant policy
--    (copied from 20260613000000_candidate_tenant_scoping). Rows with NULL
--    companyId are visible only under bypass.
-- ===========================================================================

-- goals
ALTER TABLE "goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "goals" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "goals_tenant_isolation" ON "goals";
CREATE POLICY "goals_tenant_isolation" ON "goals"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- feedback
ALTER TABLE "feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "feedback" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "feedback_tenant_isolation" ON "feedback";
CREATE POLICY "feedback_tenant_isolation" ON "feedback"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- one_on_one_meetings
ALTER TABLE "one_on_one_meetings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "one_on_one_meetings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "one_on_one_meetings_tenant_isolation" ON "one_on_one_meetings";
CREATE POLICY "one_on_one_meetings_tenant_isolation" ON "one_on_one_meetings"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- pips
ALTER TABLE "pips" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pips" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "pips_tenant_isolation" ON "pips";
CREATE POLICY "pips_tenant_isolation" ON "pips"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- 360_feedback_cycles
ALTER TABLE "360_feedback_cycles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "360_feedback_cycles" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "360_feedback_cycles_tenant_isolation" ON "360_feedback_cycles";
CREATE POLICY "360_feedback_cycles_tenant_isolation" ON "360_feedback_cycles"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- 360_feedback_requests
ALTER TABLE "360_feedback_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "360_feedback_requests" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "360_feedback_requests_tenant_isolation" ON "360_feedback_requests";
CREATE POLICY "360_feedback_requests_tenant_isolation" ON "360_feedback_requests"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- 360_feedback_responses
ALTER TABLE "360_feedback_responses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "360_feedback_responses" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "360_feedback_responses_tenant_isolation" ON "360_feedback_responses";
CREATE POLICY "360_feedback_responses_tenant_isolation" ON "360_feedback_responses"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- talent_matrix_entries
ALTER TABLE "talent_matrix_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "talent_matrix_entries" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "talent_matrix_entries_tenant_isolation" ON "talent_matrix_entries";
CREATE POLICY "talent_matrix_entries_tenant_isolation" ON "talent_matrix_entries"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- talent_calibration_sessions
ALTER TABLE "talent_calibration_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "talent_calibration_sessions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "talent_calibration_sessions_tenant_isolation" ON "talent_calibration_sessions";
CREATE POLICY "talent_calibration_sessions_tenant_isolation" ON "talent_calibration_sessions"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
    )
  );

-- ===========================================================================
-- 5) Grant the least-privilege application role access (if present).
-- ===========================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "goals" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "feedback" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "one_on_one_meetings" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "pips" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "360_feedback_cycles" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "360_feedback_requests" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "360_feedback_responses" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "talent_matrix_entries" TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "talent_calibration_sessions" TO hrms_app;
  END IF;
END
$$;
