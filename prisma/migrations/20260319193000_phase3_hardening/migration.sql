CREATE INDEX "employee_verification_events_verifiedBy_idx"
ON "employee_verification_events"("verifiedBy");

CREATE INDEX "tax_declarations_verifiedById_idx"
ON "tax_declarations"("verifiedById");

CREATE INDEX "onboarding_documents_verifiedById_idx"
ON "onboarding_documents"("verifiedById");

CREATE INDEX "knowledge_transfer_plans_ownerId_idx"
ON "knowledge_transfer_plans"("ownerId");

CREATE INDEX "surveys_createdById_idx"
ON "surveys"("createdById");

CREATE INDEX "social_groups_createdById_idx"
ON "social_groups"("createdById");

CREATE INDEX "documents_uploadedById_idx"
ON "documents"("uploadedById");

CREATE INDEX "documents_verifiedById_idx"
ON "documents"("verifiedById");

CREATE INDEX "documents_signedById_idx"
ON "documents"("signedById");

ALTER TABLE "employee_verification_events"
ADD CONSTRAINT "employee_verification_events_verifiedBy_fkey"
FOREIGN KEY ("verifiedBy") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tax_declarations"
ADD CONSTRAINT "tax_declarations_verifiedById_fkey"
FOREIGN KEY ("verifiedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "onboarding_documents"
ADD CONSTRAINT "onboarding_documents_verifiedById_fkey"
FOREIGN KEY ("verifiedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "knowledge_transfer_plans"
ADD CONSTRAINT "knowledge_transfer_plans_ownerId_fkey"
FOREIGN KEY ("ownerId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "surveys"
ADD CONSTRAINT "surveys_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "social_groups"
ADD CONSTRAINT "social_groups_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "documents"
ADD CONSTRAINT "documents_uploadedById_fkey"
FOREIGN KEY ("uploadedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "documents"
ADD CONSTRAINT "documents_verifiedById_fkey"
FOREIGN KEY ("verifiedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "documents"
ADD CONSTRAINT "documents_signedById_fkey"
FOREIGN KEY ("signedById") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "document_share_links"
ADD CONSTRAINT "document_share_links_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
