-- Additive attendance setup flags. Defaults preserve current rows:
-- geo-fence stays ON unless HR explicitly disables it; selfie stays optional.
ALTER TABLE "locations"
  ADD COLUMN IF NOT EXISTS "geoFenceEnabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "attendance_policies"
  ADD COLUMN IF NOT EXISTS "requireSelfieOnPunch" BOOLEAN NOT NULL DEFAULT false;

ALTER TYPE "AttendanceAlertType" ADD VALUE IF NOT EXISTS 'GEO_FENCE_UNCONFIGURED';
