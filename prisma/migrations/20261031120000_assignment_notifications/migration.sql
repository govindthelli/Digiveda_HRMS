-- Additive assignment-notification outbox, inbox, templates, preferences.
-- Does not drop, rename, or rewrite existing user/company/role rows.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationOutboxStatus') THEN
    CREATE TYPE "NotificationOutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'RETRY', 'COMPLETED', 'FAILED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationChannelKind') THEN
    CREATE TYPE "NotificationChannelKind" AS ENUM ('IN_APP', 'EMAIL', 'PUSH');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "notification_templates" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "eventKey" TEXT NOT NULL,
  "channel" "NotificationChannelKind" NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'en',
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "notification_templates_eventKey_channel_language_idx"
  ON "notification_templates"("eventKey", "channel", "language");
CREATE INDEX IF NOT EXISTS "notification_templates_companyId_idx"
  ON "notification_templates"("companyId");
CREATE UNIQUE INDEX IF NOT EXISTS "notification_templates_global_key"
  ON "notification_templates"("eventKey", "channel", "language")
  WHERE "companyId" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "notification_templates_company_key"
  ON "notification_templates"("companyId", "eventKey", "channel", "language")
  WHERE "companyId" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "notifications" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "recipientUserId" TEXT NOT NULL,
  "eventKey" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "link" TEXT,
  "entityType" TEXT NOT NULL DEFAULT '',
  "entityId" TEXT NOT NULL DEFAULT '',
  "actorUserId" TEXT,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notifications_recipient_event_entity_key"
  ON "notifications"("recipientUserId", "eventKey", "entityType", "entityId");
CREATE INDEX IF NOT EXISTS "notifications_recipientUserId_readAt_createdAt_idx"
  ON "notifications"("recipientUserId", "readAt", "createdAt");
CREATE INDEX IF NOT EXISTS "notifications_companyId_createdAt_idx"
  ON "notifications"("companyId", "createdAt");
CREATE INDEX IF NOT EXISTS "notifications_eventKey_idx"
  ON "notifications"("eventKey");

CREATE TABLE IF NOT EXISTS "notification_preferences" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "eventKey" TEXT NOT NULL,
  "inApp" BOOLEAN NOT NULL DEFAULT true,
  "email" BOOLEAN NOT NULL DEFAULT true,
  "push" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notification_preferences_userId_companyId_eventKey_key"
  ON "notification_preferences"("userId", "companyId", "eventKey");
CREATE INDEX IF NOT EXISTS "notification_preferences_companyId_idx"
  ON "notification_preferences"("companyId");

CREATE TABLE IF NOT EXISTS "notification_outbox" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "eventKey" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "NotificationOutboxStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "lastError" TEXT,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "lockedAt" TIMESTAMP(3),
  "lockedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notification_outbox_idempotencyKey_key"
  ON "notification_outbox"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "notification_outbox_status_nextAttemptAt_idx"
  ON "notification_outbox"("status", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "notification_outbox_companyId_eventKey_idx"
  ON "notification_outbox"("companyId", "eventKey");
CREATE INDEX IF NOT EXISTS "notification_outbox_createdAt_idx"
  ON "notification_outbox"("createdAt");

CREATE TABLE IF NOT EXISTS "notification_deliveries" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "outboxId" TEXT NOT NULL,
  "inboxNotificationId" TEXT,
  "channel" "NotificationChannelKind" NOT NULL,
  "status" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "notification_deliveries_outboxId_idx"
  ON "notification_deliveries"("outboxId");
CREATE INDEX IF NOT EXISTS "notification_deliveries_companyId_idx"
  ON "notification_deliveries"("companyId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_templates_companyId_fkey') THEN
    ALTER TABLE "notification_templates"
      ADD CONSTRAINT "notification_templates_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_companyId_fkey') THEN
    ALTER TABLE "notifications"
      ADD CONSTRAINT "notifications_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_recipientUserId_fkey') THEN
    ALTER TABLE "notifications"
      ADD CONSTRAINT "notifications_recipientUserId_fkey"
      FOREIGN KEY ("recipientUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_preferences_companyId_fkey') THEN
    ALTER TABLE "notification_preferences"
      ADD CONSTRAINT "notification_preferences_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_preferences_userId_fkey') THEN
    ALTER TABLE "notification_preferences"
      ADD CONSTRAINT "notification_preferences_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_outbox_companyId_fkey') THEN
    ALTER TABLE "notification_outbox"
      ADD CONSTRAINT "notification_outbox_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_deliveries_companyId_fkey') THEN
    ALTER TABLE "notification_deliveries"
      ADD CONSTRAINT "notification_deliveries_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_deliveries_outboxId_fkey') THEN
    ALTER TABLE "notification_deliveries"
      ADD CONSTRAINT "notification_deliveries_outboxId_fkey"
      FOREIGN KEY ("outboxId") REFERENCES "notification_outbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_deliveries_inboxNotificationId_fkey') THEN
    ALTER TABLE "notification_deliveries"
      ADD CONSTRAINT "notification_deliveries_inboxNotificationId_fkey"
      FOREIGN KEY ("inboxNotificationId") REFERENCES "notifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_tenant_isolation ON "notifications";
CREATE POLICY notifications_tenant_isolation ON "notifications"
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

ALTER TABLE "notification_preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_preferences" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_preferences_tenant_isolation ON "notification_preferences";
CREATE POLICY notification_preferences_tenant_isolation ON "notification_preferences"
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

ALTER TABLE "notification_outbox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_outbox" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_outbox_tenant_isolation ON "notification_outbox";
CREATE POLICY notification_outbox_tenant_isolation ON "notification_outbox"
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

ALTER TABLE "notification_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_deliveries" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_deliveries_tenant_isolation ON "notification_deliveries";
CREATE POLICY notification_deliveries_tenant_isolation ON "notification_deliveries"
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

-- OWN-OR-GLOBAL for templates (NULL companyId = shared default).
ALTER TABLE "notification_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_templates" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_templates_tenant_or_global ON "notification_templates";
CREATE POLICY notification_templates_tenant_or_global ON "notification_templates"
  FOR ALL
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR "companyId" IS NULL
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

INSERT INTO "permissions" ("id", "name", "code", "module", "action", "description", "resource", "canonicalKey", "defaultScope", "createdAt", "updatedAt")
VALUES
  ('a1000000-0000-4000-8000-000000000010', 'Read own in-app notifications', 'notification.inbox.read', 'notification', 'read', 'Read the caller''s in-app inbox', 'inbox', 'notification.inbox.read', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000011', 'Update own notification preferences', 'notification.preference.update', 'notification', 'update', 'Update the caller''s notification channel preferences', 'preference', 'notification.preference.update', 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000012', 'Manage notification templates', 'notification.template.manage', 'notification', 'manage', 'Manage company notification templates', 'template', 'notification.template.manage', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000013', 'Assign a performance improvement plan', 'performance.pip.assign', 'performance', 'assign', 'Open a performance improvement plan', 'pip', 'performance.pip.assign', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000014', 'Schedule a one-on-one meeting', 'performance.one_on_one.create', 'performance', 'create', 'Schedule a one-on-one meeting', 'one_on_one', 'performance.one_on_one.create', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000015', 'Approve or reject a leave request', 'leave.request.approve', 'leave', 'approve', 'Approve or reject a leave request', 'request', 'leave.request.approve', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000016', 'Assign a shift to an employee', 'attendance.shift.assign', 'attendance', 'assign', 'Assign a shift to an employee', 'shift', 'attendance.shift.assign', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000017', 'Assign an onboarding buddy', 'onboarding.task.assign', 'onboarding', 'assign', 'Assign onboarding buddy or task', 'task', 'onboarding.task.assign', 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000018', 'List performance goals in scope', 'performance.goal.read', 'performance', 'read', 'List performance goals in scope', 'goal', 'performance.goal.read', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000019', 'List performance reviews in scope', 'performance.review.read', 'performance', 'read', 'List performance reviews in scope', 'review', 'performance.review.read', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000020', 'List 360 feedback in scope', 'performance.360.read', 'performance', 'read', 'List 360 feedback in scope', '360', 'performance.360.read', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000021', 'List PIPs in scope', 'performance.pip.read', 'performance', 'read', 'List PIPs in scope', 'pip', 'performance.pip.read', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000022', 'List one-on-one meetings in scope', 'performance.one_on_one.read', 'performance', 'read', 'List one-on-one meetings in scope', 'one_on_one', 'performance.one_on_one.read', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('a1000000-0000-4000-8000-000000000023', 'List leave requests in scope', 'leave.request.read', 'leave', 'read', 'List leave requests in scope', 'request', 'leave.request.read', 'TEAM', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'OWN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code IN ('notification.inbox.read', 'notification.preference.update')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId", "scope", "createdAt", "updatedAt")
SELECT r.id, p.id, 'COMPANY', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p.code = 'notification.template.manage'
  AND r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "notification_templates" ("id", "companyId", "eventKey", "channel", "language", "subject", "body", "isActive", "createdAt", "updatedAt")
VALUES
  ('b1000000-0000-4000-8000-000000000001', NULL, 'project.assigned', 'IN_APP', 'en', 'You were assigned to {{title}}', 'You have a new project assignment: {{title}}.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000002', NULL, 'project.assigned', 'EMAIL', 'en', 'You were assigned to {{title}}', 'You have been assigned to {{title}}. Open HRMS to view the details.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000003', NULL, 'review.assigned', 'IN_APP', 'en', 'A performance review was assigned', 'A performance review for {{title}} is ready for you.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000004', NULL, 'review.assigned', 'EMAIL', 'en', 'A performance review was assigned', 'A performance review is waiting for you in HRMS.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000005', NULL, 'goal.assigned', 'IN_APP', 'en', 'A goal was assigned to you', 'Goal assigned: {{title}}.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000006', NULL, 'goal.assigned', 'EMAIL', 'en', 'A goal was assigned to you', 'A goal was assigned to you: {{title}}.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000007', NULL, 'goal.approved', 'IN_APP', 'en', 'Your goal was approved', 'Your goal "{{title}}" is now active.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000008', NULL, 'goal.approved', 'EMAIL', 'en', 'Your goal was approved', 'Your goal "{{title}}" was approved and is now active.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000009', NULL, 'three_sixty.evaluation_requested', 'IN_APP', 'en', 'You have a 360 evaluation to complete', 'Please sign in to complete your evaluation.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-00000000000a', NULL, 'three_sixty.evaluation_requested', 'EMAIL', 'en', 'You have a new evaluation request', 'Please sign in to HRMS to complete your evaluation. Details are available only in the app.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-00000000000b', NULL, 'three_sixty.nomination_requested', 'IN_APP', 'en', 'You were nominated as a 360 reviewer', 'Please sign in to review the nomination.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-00000000000c', NULL, 'three_sixty.nomination_requested', 'EMAIL', 'en', 'You have a new evaluation request', 'Please sign in to HRMS. Nomination details are available only in the app.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-00000000000d', NULL, 'pip.assigned', 'IN_APP', 'en', 'A performance plan was assigned', 'Please sign in to view the plan assigned to you.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-00000000000e', NULL, 'pip.assigned', 'EMAIL', 'en', 'You have a new HR request', 'Please sign in to HRMS to view a new request assigned to you.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-00000000000f', NULL, 'one_on_one.scheduled', 'IN_APP', 'en', 'A 1:1 was scheduled', 'A one-on-one meeting was scheduled: {{title}}.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000010', NULL, 'one_on_one.scheduled', 'EMAIL', 'en', 'A 1:1 was scheduled', 'A one-on-one meeting was scheduled. Open HRMS for details.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000011', NULL, 'leave.status_changed', 'IN_APP', 'en', 'Your leave request was updated', 'Your leave request status is now {{status}}.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000012', NULL, 'leave.status_changed', 'EMAIL', 'en', 'Your leave request was updated', 'Your leave request was updated. Open HRMS for details.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000013', NULL, 'attendance.shift_assigned', 'IN_APP', 'en', 'A shift was assigned to you', 'You were assigned a new shift.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000014', NULL, 'attendance.shift_assigned', 'EMAIL', 'en', 'A shift was assigned to you', 'A shift was assigned to you. Open HRMS for the roster details.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000015', NULL, 'onboarding.buddy_assigned', 'IN_APP', 'en', 'An onboarding buddy was assigned', '{{title}}', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('b1000000-0000-4000-8000-000000000016', NULL, 'onboarding.buddy_assigned', 'EMAIL', 'en', 'An onboarding buddy was assigned', 'An onboarding buddy was assigned. Open HRMS for details.', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
