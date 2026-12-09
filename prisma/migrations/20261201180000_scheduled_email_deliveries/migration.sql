-- Forward-only. Records a scheduled lifecycle email only after the provider accepts it.
-- Rollback is a later forward migration that drops this table. Do not delete the rows in place.
CREATE TABLE "scheduled_email_deliveries" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "scheduled_email_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "scheduled_email_deliveries_companyId_eventKey_subjectId_businessDate_key"
  ON "scheduled_email_deliveries"("companyId", "eventKey", "subjectId", "businessDate");

CREATE INDEX "scheduled_email_deliveries_companyId_businessDate_idx"
  ON "scheduled_email_deliveries"("companyId", "businessDate");

ALTER TABLE "scheduled_email_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_email_deliveries" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scheduled_email_deliveries_tenant_isolation ON "scheduled_email_deliveries";
CREATE POLICY scheduled_email_deliveries_tenant_isolation ON "scheduled_email_deliveries"
  FOR ALL USING (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')))
  WITH CHECK (current_setting('app.tenant_bypass', true) = 'on' OR (NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')));

INSERT INTO "email_content_templates" (
    "id", "templateKey", "templateName", "subject", "htmlContent", "description", "variables", "isActive", "createdAt", "updatedAt"
) VALUES
(
    'c1b2c3d4-e5f6-7890-abcd-ef1234567821',
    'birthday-wish',
    'Birthday wish',
    'Happy Birthday {name}!',
    '<p>Dear {{name}},</p><p>Wishing you a happy birthday.</p>',
    'Inactive rows use birthday-wish.hbs. Sent only after the provider accepts the message.',
    '["name"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    'c1b2c3d4-e5f6-7890-abcd-ef1234567822',
    'system-notification',
    'System notification',
    '{subject}',
    '<p>{{message}}</p>',
    'Inactive rows use system-notification.hbs. Used by probation, contract, and attendance regularization digests.',
    '["subject","message"]',
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("templateKey") DO NOTHING;
