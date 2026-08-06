-- Module 18 completion: routing rules, KB FAQ metadata

CREATE TABLE "ticket_routing_rules" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" "TicketCategory" NOT NULL,
  "priority" "TicketPriority",
  "assigneeId" TEXT,
  "escalationAssigneeId" TEXT,
  "slaHours" INTEGER,
  "escalationHours" INTEGER,
  "autoAssign" BOOLEAN NOT NULL DEFAULT true,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ticket_routing_rules_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ticket_routing_rules_category_isActive_idx"
ON "ticket_routing_rules"("category", "isActive");

CREATE INDEX "ticket_routing_rules_category_priority_isActive_idx"
ON "ticket_routing_rules"("category", "priority", "isActive");

CREATE INDEX "ticket_routing_rules_assigneeId_idx"
ON "ticket_routing_rules"("assigneeId");

CREATE INDEX "ticket_routing_rules_escalationAssigneeId_idx"
ON "ticket_routing_rules"("escalationAssigneeId");

CREATE INDEX "ticket_routing_rules_createdById_idx"
ON "ticket_routing_rules"("createdById");

ALTER TABLE "ticket_routing_rules"
ADD CONSTRAINT "ticket_routing_rules_assigneeId_fkey"
FOREIGN KEY ("assigneeId") REFERENCES "employees"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ticket_routing_rules"
ADD CONSTRAINT "ticket_routing_rules_escalationAssigneeId_fkey"
FOREIGN KEY ("escalationAssigneeId") REFERENCES "employees"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ticket_routing_rules"
ADD CONSTRAINT "ticket_routing_rules_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "employees"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tickets"
ADD COLUMN "routingRuleId" TEXT;

CREATE INDEX "tickets_routingRuleId_idx"
ON "tickets"("routingRuleId");

ALTER TABLE "tickets"
ADD CONSTRAINT "tickets_routingRuleId_fkey"
FOREIGN KEY ("routingRuleId") REFERENCES "ticket_routing_rules"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "knowledge_base_articles"
ADD COLUMN "isFaq" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "faqOrder" INTEGER;

CREATE INDEX "knowledge_base_articles_isFaq_isPublished_idx"
ON "knowledge_base_articles"("isFaq", "isPublished");

CREATE INDEX "knowledge_base_articles_faqOrder_idx"
ON "knowledge_base_articles"("faqOrder");
