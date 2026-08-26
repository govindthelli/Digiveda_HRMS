-- Correct the attendance-day off-by-one.
--
-- `attendances.date` is a DATE, which Postgres truncates in UTC. The application
-- wrote the *instant* of local midnight (18:30Z the previous day for IST), so every
-- row in a UTC+ deployment was stamped one calendar day early. Payroll counts
-- present-days with `date BETWEEN period_start AND period_end`, so a day worked on
-- the 1st of a month fell into the previous pay period.
--
-- The application side is fixed in src/common/utils/calendar-date.util.ts; this
-- migration realigns the rows written before that.
--
-- Only rows whose employee sits in a POSITIVE UTC offset are affected: in a UTC-
-- zone local midnight is later than UTC midnight on the same day, so those rows
-- already truncated to the correct date. The offset is evaluated per row against
-- that row's own date, so historical DST transitions are honoured.
--
-- The shift is applied in two phases. `attendances_employeeId_date_key` is a plain
-- UNIQUE INDEX, so it is enforced row-by-row and cannot be deferred: moving a row
-- from D to D+1 while that employee's own D+1 row still sits there would collide
-- mid-statement, even though the end state is collision-free. Parking the rows far
-- outside the live range first removes the overlap.
--
-- Idempotence: guarded by a marker table, because shifting twice would be as wrong
-- as not shifting at all.

CREATE TABLE IF NOT EXISTS "_attendance_calendar_date_backfill" (
  "id"          integer PRIMARY KEY DEFAULT 1,
  "appliedAt"   timestamptz NOT NULL DEFAULT now(),
  "rowsShifted" integer     NOT NULL,
  CONSTRAINT "_attendance_calendar_date_backfill_single_row" CHECK ("id" = 1)
);

DO $$
DECLARE
  shifted integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM "_attendance_calendar_date_backfill" WHERE "id" = 1) THEN
    RAISE NOTICE 'attendance calendar-date backfill already applied; skipping';
    RETURN;
  END IF;

  CREATE TEMP TABLE "_attendance_shift_ids" ON COMMIT DROP AS
  SELECT a."id"
  FROM "attendances" a
  JOIN "employees" e ON e."id" = a."employeeId"
  LEFT JOIN "locations" l ON l."id" = e."locationId"
  LEFT JOIN "companies" c ON c."id" = e."companyId"
  CROSS JOIN LATERAL (
    SELECT COALESCE(l."timezone", c."timezone", 'Asia/Kolkata') AS tz
  ) z
  -- Positive UTC offset at this row's own date: local midnight, read as an instant,
  -- lands before the UTC midnight of the same calendar day.
  WHERE (a."date"::timestamp AT TIME ZONE z.tz) < (a."date"::timestamp AT TIME ZONE 'UTC');

  -- Phase 1: park them well beyond any live date so no intermediate state collides.
  UPDATE "attendances" a
  SET "date" = a."date" + INTERVAL '10000 days'
  FROM "_attendance_shift_ids" s
  WHERE a."id" = s."id";

  GET DIAGNOSTICS shifted = ROW_COUNT;

  -- Phase 2: bring them back, net +1 day.
  UPDATE "attendances" a
  SET "date" = a."date" - INTERVAL '9999 days'
  FROM "_attendance_shift_ids" s
  WHERE a."id" = s."id";

  INSERT INTO "_attendance_calendar_date_backfill" ("id", "rowsShifted")
  VALUES (1, shifted);

  RAISE NOTICE 'attendance calendar-date backfill shifted % row(s) forward by one day', shifted;
END $$;
