-- Additive hire-conversion state. Does not drop, rename, or rewrite existing rows.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'JoiningStatus') THEN
    CREATE TYPE "JoiningStatus" AS ENUM (
      'OFFER_ACCEPTED',
      'PRE_JOINING',
      'DOCUMENTS_PENDING',
      'READY_TO_JOIN',
      'JOINED',
      'NO_SHOW',
      'CANCELLED'
    );
  END IF;
END $$;

ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "joiningStatus" "JoiningStatus";
ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "salaryDraft" JSONB;
ALTER TABLE "onboardings" ADD COLUMN IF NOT EXISTS "joiningStatus" "JoiningStatus";

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('a1000000-0000-4000-8000-000000000029', 'Convert an accepted offer into an employee', 'recruitment.offer.convert', 'recruitment', 'convert', 'Create the employee and onboarding case from an accepted offer', 'offer', 'recruitment.offer.convert', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code = 'recruitment.offer.convert'
  AND r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "notification_templates" ("id", "companyId", "eventKey", "channel", "language", "subject", "body", "isActive", "createdAt", "updatedAt")
VALUES
  ('b1000000-0000-4000-8000-000000000040', NULL, 'recruitment.hire.converted', 'IN_APP', 'en', '{{candidateName}} is ready for pre-joining', '{{candidateName}} ({{employeeCode}}) is in pre-joining for {{title}}. They set a password from Forgot password.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000041', NULL, 'recruitment.hire.converted', 'EMAIL', 'en', '{{candidateName}} is ready for pre-joining', '{{candidateName}} ({{employeeCode}}) is in pre-joining for {{title}}. Open HRMS to review the checklist. The new hire sets a password from Forgot password.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
