-- Create enums for communication hub expansion
CREATE TYPE "AnnouncementAudienceScope" AS ENUM ('COMPANY', 'DEPARTMENT', 'LOCATION', 'CUSTOM');
CREATE TYPE "NewsletterDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'OPENED');
CREATE TYPE "MessageThreadType" AS ENUM ('DIRECT', 'GROUP', 'CHANNEL');

-- Extend announcements for targeting, scheduling, archive, media and acknowledgements
ALTER TABLE "announcements"
ADD COLUMN "audienceScope" "AnnouncementAudienceScope" NOT NULL DEFAULT 'COMPANY',
ADD COLUMN "boardCategory" TEXT,
ADD COLUMN "isArchived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "scheduledAt" TIMESTAMP(3),
ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "notificationSentAt" TIMESTAMP(3),
ADD COLUMN "targetDepartmentIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "targetLocationIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "targetEmployeeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "mediaAttachments" JSONB,
ADD COLUMN "requiresAcknowledgement" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "announcements_isArchived_idx" ON "announcements"("isArchived");
CREATE INDEX "announcements_scheduledAt_idx" ON "announcements"("scheduledAt");
CREATE INDEX "announcements_companyId_isPublished_isArchived_idx"
ON "announcements"("companyId", "isPublished", "isArchived");

-- Announcement read receipts
CREATE TABLE "announcement_read_receipts" (
  "id" TEXT NOT NULL,
  "announcementId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "announcement_read_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "announcement_read_receipts_announcementId_employeeId_key"
ON "announcement_read_receipts"("announcementId", "employeeId");
CREATE INDEX "announcement_read_receipts_announcementId_idx"
ON "announcement_read_receipts"("announcementId");
CREATE INDEX "announcement_read_receipts_employeeId_idx"
ON "announcement_read_receipts"("employeeId");
CREATE INDEX "announcement_read_receipts_readAt_idx"
ON "announcement_read_receipts"("readAt");

ALTER TABLE "announcement_read_receipts"
ADD CONSTRAINT "announcement_read_receipts_announcementId_fkey"
FOREIGN KEY ("announcementId") REFERENCES "announcements"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "announcement_read_receipts"
ADD CONSTRAINT "announcement_read_receipts_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Announcement acknowledgements
CREATE TABLE "announcement_acknowledgements" (
  "id" TEXT NOT NULL,
  "announcementId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "note" TEXT,
  "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "announcement_acknowledgements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "announcement_acknowledgements_announcementId_employeeId_key"
ON "announcement_acknowledgements"("announcementId", "employeeId");
CREATE INDEX "announcement_acknowledgements_announcementId_idx"
ON "announcement_acknowledgements"("announcementId");
CREATE INDEX "announcement_acknowledgements_employeeId_idx"
ON "announcement_acknowledgements"("employeeId");
CREATE INDEX "announcement_acknowledgements_acknowledgedAt_idx"
ON "announcement_acknowledgements"("acknowledgedAt");

ALTER TABLE "announcement_acknowledgements"
ADD CONSTRAINT "announcement_acknowledgements_announcementId_fkey"
FOREIGN KEY ("announcementId") REFERENCES "announcements"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "announcement_acknowledgements"
ADD CONSTRAINT "announcement_acknowledgements_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Newsletter templates
CREATE TABLE "newsletter_templates" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "subjectTemplate" TEXT NOT NULL,
  "contentTemplate" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdByEmployeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "newsletter_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "newsletter_templates_companyId_name_key"
ON "newsletter_templates"("companyId", "name");
CREATE INDEX "newsletter_templates_companyId_idx"
ON "newsletter_templates"("companyId");
CREATE INDEX "newsletter_templates_isActive_idx"
ON "newsletter_templates"("isActive");

-- Extend newsletters with targeting, template reference and analytics
ALTER TABLE "newsletters"
ADD COLUMN "templateId" TEXT,
ADD COLUMN "lastDistributionAt" TIMESTAMP(3),
ADD COLUMN "recipientDepartmentIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "recipientLocationIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "recipientEmployeeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "analyticsSnapshot" JSONB;

CREATE INDEX "newsletters_templateId_idx" ON "newsletters"("templateId");
CREATE INDEX "newsletters_lastDistributionAt_idx" ON "newsletters"("lastDistributionAt");

ALTER TABLE "newsletters"
ADD CONSTRAINT "newsletters_templateId_fkey"
FOREIGN KEY ("templateId") REFERENCES "newsletter_templates"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

-- Newsletter delivery tracking
CREATE TABLE "newsletter_deliveries" (
  "id" TEXT NOT NULL,
  "newsletterId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT,
  "recipientEmail" TEXT NOT NULL,
  "status" "NewsletterDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "sentAt" TIMESTAMP(3),
  "openedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "providerMessageId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "newsletter_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "newsletter_deliveries_newsletterId_recipientEmail_key"
ON "newsletter_deliveries"("newsletterId", "recipientEmail");
CREATE INDEX "newsletter_deliveries_newsletterId_idx"
ON "newsletter_deliveries"("newsletterId");
CREATE INDEX "newsletter_deliveries_companyId_idx"
ON "newsletter_deliveries"("companyId");
CREATE INDEX "newsletter_deliveries_employeeId_idx"
ON "newsletter_deliveries"("employeeId");
CREATE INDEX "newsletter_deliveries_status_idx"
ON "newsletter_deliveries"("status");

ALTER TABLE "newsletter_deliveries"
ADD CONSTRAINT "newsletter_deliveries_newsletterId_fkey"
FOREIGN KEY ("newsletterId") REFERENCES "newsletters"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_deliveries"
ADD CONSTRAINT "newsletter_deliveries_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

-- Extend message threads/messages for explicit direct/group/channel and file sharing
ALTER TABLE "message_threads"
ADD COLUMN "threadType" "MessageThreadType" NOT NULL DEFAULT 'GROUP';

CREATE INDEX "message_threads_threadType_idx" ON "message_threads"("threadType");

ALTER TABLE "thread_messages"
ALTER COLUMN "content" DROP NOT NULL,
ADD COLUMN "attachments" JSONB;

CREATE INDEX "thread_messages_threadId_createdAt_idx"
ON "thread_messages"("threadId", "createdAt");
