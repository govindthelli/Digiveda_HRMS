-- Module 3 end-to-end completion:
-- WFH verification/activity jobs, biometric fallback alerts, location holiday joins,
-- and persisted head-office location metadata.

ALTER TABLE "locations"
  ADD COLUMN IF NOT EXISTS "isHeadOffice" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "wfh_requests"
  ADD COLUMN IF NOT EXISTS "activityTrackingIntervalMinutes" INTEGER NOT NULL DEFAULT 15;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AttendanceAlertType') THEN
    ALTER TYPE "AttendanceAlertType" ADD VALUE IF NOT EXISTS 'WFH_LOCATION_VERIFICATION_DUE';
    ALTER TYPE "AttendanceAlertType" ADD VALUE IF NOT EXISTS 'WFH_ACTIVITY_GAP';
    ALTER TYPE "AttendanceAlertType" ADD VALUE IF NOT EXISTS 'BIOMETRIC_FALLBACK_USED';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WfhLocationChallengeStatus') THEN
    CREATE TYPE "WfhLocationChallengeStatus" AS ENUM ('PENDING', 'VERIFIED', 'MISSED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "location_holidays" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "holidayId" TEXT NOT NULL,
  "locationId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "location_holidays_pkey" PRIMARY KEY ("id")
);

INSERT INTO "location_holidays" ("id", "companyId", "holidayId", "locationId", "createdAt", "updatedAt")
SELECT CONCAT('lh_', h."id", '_', h."locationId"), h."companyId", h."id", h."locationId", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "holidays" h
WHERE h."locationId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "location_holidays" lh
    WHERE lh."holidayId" = h."id"
      AND lh."locationId" = h."locationId"
  );

CREATE TABLE IF NOT EXISTS "wfh_location_verification_challenges" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "wfhRequestId" TEXT NOT NULL,
  "attendanceId" TEXT,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "intervalMinutes" INTEGER NOT NULL,
  "status" "WfhLocationChallengeStatus" NOT NULL DEFAULT 'PENDING',
  "challengedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verifiedAt" TIMESTAMP(3),
  "latitude" DECIMAL(10,8),
  "longitude" DECIMAL(11,8),
  "ipAddress" TEXT,
  "alertId" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "wfh_location_verification_challenges_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "wfh_activity_samples" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "wfhRequestId" TEXT NOT NULL,
  "attendanceId" TEXT,
  "sampledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "activityScore" DECIMAL(5,2),
  "activeWindowSeconds" INTEGER,
  "idleSeconds" INTEGER,
  "keyboardEvents" INTEGER,
  "mouseEvents" INTEGER,
  "appFocusEvents" INTEGER,
  "source" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "wfh_activity_samples_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'location_holidays_companyId_fkey') THEN
    ALTER TABLE "location_holidays"
      ADD CONSTRAINT "location_holidays_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'location_holidays_holidayId_fkey') THEN
    ALTER TABLE "location_holidays"
      ADD CONSTRAINT "location_holidays_holidayId_fkey"
      FOREIGN KEY ("holidayId") REFERENCES "holidays"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'location_holidays_locationId_fkey') THEN
    ALTER TABLE "location_holidays"
      ADD CONSTRAINT "location_holidays_locationId_fkey"
      FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'location_holidays_holidayId_locationId_key') THEN
    ALTER TABLE "location_holidays"
      ADD CONSTRAINT "location_holidays_holidayId_locationId_key" UNIQUE ("holidayId", "locationId");
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wfh_location_verification_challenges_employeeId_fkey') THEN
    ALTER TABLE "wfh_location_verification_challenges"
      ADD CONSTRAINT "wfh_location_verification_challenges_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wfh_location_verification_challenges_wfhRequestId_fkey') THEN
    ALTER TABLE "wfh_location_verification_challenges"
      ADD CONSTRAINT "wfh_location_verification_challenges_wfhRequestId_fkey"
      FOREIGN KEY ("wfhRequestId") REFERENCES "wfh_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wfh_location_verification_challenges_attendanceId_fkey') THEN
    ALTER TABLE "wfh_location_verification_challenges"
      ADD CONSTRAINT "wfh_location_verification_challenges_attendanceId_fkey"
      FOREIGN KEY ("attendanceId") REFERENCES "attendances"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wfh_activity_samples_employeeId_fkey') THEN
    ALTER TABLE "wfh_activity_samples"
      ADD CONSTRAINT "wfh_activity_samples_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wfh_activity_samples_wfhRequestId_fkey') THEN
    ALTER TABLE "wfh_activity_samples"
      ADD CONSTRAINT "wfh_activity_samples_wfhRequestId_fkey"
      FOREIGN KEY ("wfhRequestId") REFERENCES "wfh_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wfh_activity_samples_attendanceId_fkey') THEN
    ALTER TABLE "wfh_activity_samples"
      ADD CONSTRAINT "wfh_activity_samples_attendanceId_fkey"
      FOREIGN KEY ("attendanceId") REFERENCES "attendances"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "location_holidays_companyId_idx" ON "location_holidays"("companyId");
CREATE INDEX IF NOT EXISTS "location_holidays_holidayId_idx" ON "location_holidays"("holidayId");
CREATE INDEX IF NOT EXISTS "location_holidays_locationId_idx" ON "location_holidays"("locationId");
CREATE INDEX IF NOT EXISTS "location_holidays_companyId_locationId_idx" ON "location_holidays"("companyId", "locationId");

CREATE INDEX IF NOT EXISTS "wfh_location_verification_challenges_companyId_idx" ON "wfh_location_verification_challenges"("companyId");
CREATE INDEX IF NOT EXISTS "wfh_location_verification_challenges_employeeId_idx" ON "wfh_location_verification_challenges"("employeeId");
CREATE INDEX IF NOT EXISTS "wfh_location_verification_challenges_wfhRequestId_idx" ON "wfh_location_verification_challenges"("wfhRequestId");
CREATE INDEX IF NOT EXISTS "wfh_location_verification_challenges_attendanceId_idx" ON "wfh_location_verification_challenges"("attendanceId");
CREATE INDEX IF NOT EXISTS "wfh_location_verification_challenges_status_dueAt_idx" ON "wfh_location_verification_challenges"("status", "dueAt");
CREATE INDEX IF NOT EXISTS "wfh_location_verification_challenges_employeeId_status_dueAt_idx" ON "wfh_location_verification_challenges"("employeeId", "status", "dueAt");

CREATE INDEX IF NOT EXISTS "wfh_activity_samples_companyId_idx" ON "wfh_activity_samples"("companyId");
CREATE INDEX IF NOT EXISTS "wfh_activity_samples_employeeId_idx" ON "wfh_activity_samples"("employeeId");
CREATE INDEX IF NOT EXISTS "wfh_activity_samples_wfhRequestId_idx" ON "wfh_activity_samples"("wfhRequestId");
CREATE INDEX IF NOT EXISTS "wfh_activity_samples_attendanceId_idx" ON "wfh_activity_samples"("attendanceId");
CREATE INDEX IF NOT EXISTS "wfh_activity_samples_sampledAt_idx" ON "wfh_activity_samples"("sampledAt");
CREATE INDEX IF NOT EXISTS "wfh_activity_samples_employeeId_sampledAt_idx" ON "wfh_activity_samples"("employeeId", "sampledAt");
