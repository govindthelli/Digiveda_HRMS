-- Module 18 tenant hardening, KB integrity, and service request privacy support

ALTER TABLE "tickets" ADD COLUMN "companyId" TEXT;
UPDATE "tickets" AS "t"
SET "companyId" = "e"."companyId"
FROM "employees" AS "e"
WHERE "t"."requesterId" = "e"."id"
  AND "t"."companyId" IS NULL;
ALTER TABLE "tickets" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "tickets"
ADD CONSTRAINT "tickets_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
DROP INDEX IF EXISTS "tickets_ticketNumber_key";
CREATE UNIQUE INDEX "tickets_companyId_ticketNumber_key" ON "tickets"("companyId", "ticketNumber");
CREATE INDEX "tickets_companyId_idx" ON "tickets"("companyId");
CREATE INDEX "tickets_companyId_status_idx" ON "tickets"("companyId", "status");
CREATE INDEX "tickets_companyId_category_idx" ON "tickets"("companyId", "category");

ALTER TABLE "ticket_routing_rules" ADD COLUMN "companyId" TEXT;
UPDATE "ticket_routing_rules" AS "r"
SET "companyId" = COALESCE(
  (
    SELECT "creator"."companyId"
    FROM "employees" AS "creator"
    WHERE "creator"."id" = "r"."createdById"
  ),
  (
    SELECT "assignee"."companyId"
    FROM "employees" AS "assignee"
    WHERE "assignee"."id" = "r"."assigneeId"
  ),
  (
    SELECT "escalation"."companyId"
    FROM "employees" AS "escalation"
    WHERE "escalation"."id" = "r"."escalationAssigneeId"
  ),
  (
    SELECT "t"."companyId"
    FROM "tickets" AS "t"
    WHERE "t"."routingRuleId" = "r"."id"
    ORDER BY "t"."createdAt" ASC
    LIMIT 1
  )
)
WHERE "r"."companyId" IS NULL;
ALTER TABLE "ticket_routing_rules" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "ticket_routing_rules"
ADD CONSTRAINT "ticket_routing_rules_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "ticket_routing_rules_companyId_idx" ON "ticket_routing_rules"("companyId");
CREATE INDEX "ticket_routing_rules_companyId_category_isActive_idx"
ON "ticket_routing_rules"("companyId", "category", "isActive");

ALTER TABLE "ticket_comments" ADD COLUMN "companyId" TEXT;
UPDATE "ticket_comments" AS "c"
SET "companyId" = COALESCE(
  (
    SELECT "t"."companyId"
    FROM "tickets" AS "t"
    WHERE "t"."id" = "c"."ticketId"
  ),
  (
    SELECT "e"."companyId"
    FROM "employees" AS "e"
    WHERE "e"."id" = "c"."authorId"
  )
)
WHERE "c"."companyId" IS NULL;
ALTER TABLE "ticket_comments" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "ticket_comments"
ADD CONSTRAINT "ticket_comments_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "ticket_comments_companyId_idx" ON "ticket_comments"("companyId");
CREATE INDEX "ticket_comments_companyId_ticketId_idx" ON "ticket_comments"("companyId", "ticketId");

ALTER TABLE "knowledge_base_articles" ADD COLUMN "companyId" TEXT;
UPDATE "knowledge_base_articles" AS "a"
SET "companyId" = "author"."companyId"
FROM "employees" AS "author"
WHERE "a"."authorId" = "author"."id"
  AND "a"."companyId" IS NULL;
ALTER TABLE "knowledge_base_articles" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "knowledge_base_articles"
ADD CONSTRAINT "knowledge_base_articles_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
DROP INDEX IF EXISTS "knowledge_base_articles_slug_key";
CREATE UNIQUE INDEX "knowledge_base_articles_companyId_slug_key"
ON "knowledge_base_articles"("companyId", "slug");
CREATE INDEX "knowledge_base_articles_companyId_idx" ON "knowledge_base_articles"("companyId");
CREATE INDEX "knowledge_base_articles_companyId_isPublished_idx"
ON "knowledge_base_articles"("companyId", "isPublished");
CREATE INDEX "knowledge_base_articles_companyId_category_idx"
ON "knowledge_base_articles"("companyId", "category");

CREATE TABLE "knowledge_base_article_feedback" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "articleId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "helpful" BOOLEAN NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "knowledge_base_article_feedback_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "knowledge_base_article_views" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "articleId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "viewDate" DATE NOT NULL,
  "firstViewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastViewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "viewCount" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "knowledge_base_article_views_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "kb_article_feedback_company_article_employee_key"
ON "knowledge_base_article_feedback"("companyId", "articleId", "employeeId");
CREATE INDEX "kb_article_feedback_companyId_idx" ON "knowledge_base_article_feedback"("companyId");
CREATE INDEX "kb_article_feedback_employeeId_idx" ON "knowledge_base_article_feedback"("employeeId");
CREATE INDEX "kb_article_feedback_articleId_idx" ON "knowledge_base_article_feedback"("articleId");

CREATE UNIQUE INDEX "kb_article_views_company_article_employee_date_key"
ON "knowledge_base_article_views"("companyId", "articleId", "employeeId", "viewDate");
CREATE INDEX "kb_article_views_companyId_idx" ON "knowledge_base_article_views"("companyId");
CREATE INDEX "kb_article_views_employeeId_idx" ON "knowledge_base_article_views"("employeeId");
CREATE INDEX "kb_article_views_articleId_idx" ON "knowledge_base_article_views"("articleId");
CREATE INDEX "kb_article_views_viewDate_idx" ON "knowledge_base_article_views"("viewDate");

ALTER TABLE "knowledge_base_article_feedback"
ADD CONSTRAINT "knowledge_base_article_feedback_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_base_article_feedback"
ADD CONSTRAINT "knowledge_base_article_feedback_articleId_fkey"
FOREIGN KEY ("articleId") REFERENCES "knowledge_base_articles"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_base_article_feedback"
ADD CONSTRAINT "knowledge_base_article_feedback_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_base_article_views"
ADD CONSTRAINT "knowledge_base_article_views_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_base_article_views"
ADD CONSTRAINT "knowledge_base_article_views_articleId_fkey"
FOREIGN KEY ("articleId") REFERENCES "knowledge_base_articles"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_base_article_views"
ADD CONSTRAINT "knowledge_base_article_views_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "service_catalog_items" ADD COLUMN "companyId" TEXT;
UPDATE "service_catalog_items" AS "s"
SET "companyId" = COALESCE(
  (
    SELECT "creator"."companyId"
    FROM "employees" AS "creator"
    WHERE "creator"."id" = "s"."createdById"
  ),
  (
    SELECT "owner"."companyId"
    FROM "employees" AS "owner"
    WHERE "owner"."id" = "s"."ownerId"
  ),
  (
    SELECT "requester"."companyId"
    FROM "service_requests" AS "r"
    INNER JOIN "employees" AS "requester" ON "r"."requesterId" = "requester"."id"
    WHERE "r"."serviceId" = "s"."id"
    ORDER BY "r"."createdAt" ASC
    LIMIT 1
  )
)
WHERE "s"."companyId" IS NULL;
ALTER TABLE "service_catalog_items" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "service_catalog_items"
ADD CONSTRAINT "service_catalog_items_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
DROP INDEX IF EXISTS "service_catalog_items_serviceCode_key";
CREATE UNIQUE INDEX "service_catalog_items_companyId_serviceCode_key"
ON "service_catalog_items"("companyId", "serviceCode");
CREATE INDEX "service_catalog_items_companyId_idx" ON "service_catalog_items"("companyId");
CREATE INDEX "service_catalog_items_companyId_category_idx"
ON "service_catalog_items"("companyId", "category");
CREATE INDEX "service_catalog_items_companyId_status_idx"
ON "service_catalog_items"("companyId", "status");

ALTER TABLE "service_requests" ADD COLUMN "companyId" TEXT;
UPDATE "service_requests" AS "r"
SET "companyId" = COALESCE(
  (
    SELECT "requester"."companyId"
    FROM "employees" AS "requester"
    WHERE "requester"."id" = "r"."requesterId"
  ),
  (
    SELECT "service"."companyId"
    FROM "service_catalog_items" AS "service"
    WHERE "service"."id" = "r"."serviceId"
  )
)
WHERE "r"."companyId" IS NULL;
ALTER TABLE "service_requests" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "service_requests"
ADD CONSTRAINT "service_requests_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
DROP INDEX IF EXISTS "service_requests_requestNumber_key";
CREATE UNIQUE INDEX "service_requests_companyId_requestNumber_key"
ON "service_requests"("companyId", "requestNumber");
CREATE INDEX "service_requests_companyId_idx" ON "service_requests"("companyId");
CREATE INDEX "service_requests_companyId_status_idx" ON "service_requests"("companyId", "status");
CREATE INDEX "service_requests_companyId_requesterId_idx"
ON "service_requests"("companyId", "requesterId");
