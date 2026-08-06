-- Phase 3 enum integrity hardening for audited text fields.
CREATE TYPE "BiometricProvider" AS ENUM ('ZKTECO', 'BIOMAX', 'HID_ACCESS', 'CUSTOM_BIOMETRIC');

CREATE TYPE "BiometricSyncStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED', 'PARTIAL');

CREATE TYPE "CourseModuleContentType" AS ENUM (
  'SCORM',
  'VIDEO',
  'DOCUMENT',
  'HTML',
  'QUIZ',
  'ASSIGNMENT',
  'CERTIFICATE_TEMPLATE'
);

CREATE TYPE "SocialGroupMemberRole" AS ENUM ('ADMIN', 'MODERATOR', 'MEMBER');

CREATE TYPE "ApiKeyUsageMethod" AS ENUM (
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'TRACE',
  'CONNECT',
  'OTHER'
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "biometric_devices"
    WHERE "provider" IS NOT NULL
      AND TRIM(UPPER("provider")) NOT IN ('ZKTECO', 'BIOMAX', 'HID_ACCESS', 'CUSTOM_BIOMETRIC')
  ) THEN
    RAISE EXCEPTION
      'Invalid biometric_devices.provider values exist; clean them before applying 20260319210000_phase3_enum_integrity';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "biometric_sync_logs"
    WHERE TRIM(UPPER("status")) NOT IN ('RUNNING', 'COMPLETED', 'FAILED', 'PARTIAL')
  ) THEN
    RAISE EXCEPTION
      'Invalid biometric_sync_logs.status values exist; clean them before applying 20260319210000_phase3_enum_integrity';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "course_modules"
    WHERE "contentType" IS NOT NULL
      AND TRIM(UPPER("contentType")) NOT IN (
        'SCORM',
        'VIDEO',
        'DOCUMENT',
        'HTML',
        'QUIZ',
        'ASSIGNMENT',
        'CERTIFICATE_TEMPLATE'
      )
  ) THEN
    RAISE EXCEPTION
      'Invalid course_modules.contentType values exist; clean them before applying 20260319210000_phase3_enum_integrity';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "social_group_members"
    WHERE TRIM(UPPER("role")) NOT IN ('ADMIN', 'MODERATOR', 'MEMBER')
  ) THEN
    RAISE EXCEPTION
      'Invalid social_group_members.role values exist; clean them before applying 20260319210000_phase3_enum_integrity';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "api_key_usage_logs"
    WHERE TRIM(UPPER("method")) NOT IN (
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'HEAD',
      'OPTIONS',
      'TRACE',
      'CONNECT',
      'OTHER'
    )
  ) THEN
    RAISE EXCEPTION
      'Invalid api_key_usage_logs.method values exist; clean them before applying 20260319210000_phase3_enum_integrity';
  END IF;
END
$$;

ALTER TABLE "biometric_devices"
  ALTER COLUMN "provider" TYPE "BiometricProvider"
  USING (
    CASE
      WHEN "provider" IS NULL THEN NULL
      ELSE TRIM(UPPER("provider"))::"BiometricProvider"
    END
  );

ALTER TABLE "biometric_sync_logs"
  ALTER COLUMN "status" TYPE "BiometricSyncStatus"
  USING (TRIM(UPPER("status"))::"BiometricSyncStatus");

ALTER TABLE "course_modules"
  ALTER COLUMN "contentType" TYPE "CourseModuleContentType"
  USING (
    CASE
      WHEN "contentType" IS NULL THEN NULL
      ELSE TRIM(UPPER("contentType"))::"CourseModuleContentType"
    END
  );

ALTER TABLE "social_group_members"
  ALTER COLUMN "role" DROP DEFAULT,
  ALTER COLUMN "role" TYPE "SocialGroupMemberRole"
  USING (TRIM(UPPER("role"))::"SocialGroupMemberRole"),
  ALTER COLUMN "role" SET DEFAULT 'MEMBER';

ALTER TABLE "api_key_usage_logs"
  ALTER COLUMN "method" TYPE "ApiKeyUsageMethod"
  USING (TRIM(UPPER("method"))::"ApiKeyUsageMethod");
