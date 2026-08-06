DO $$
BEGIN
  CREATE TYPE "FormTemplateStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "FormSubmissionStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'REVIEWED', 'REJECTED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "document_share_links" ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "letter_templates" ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "generated_letters" ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "policy_documents" ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "policy_acknowledgements" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

CREATE TABLE IF NOT EXISTS "document_form_templates" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "purpose" TEXT NOT NULL,
  "audience" TEXT,
  "language" TEXT NOT NULL DEFAULT 'en-IN',
  "schema" JSONB NOT NULL,
  "status" "FormTemplateStatus" NOT NULL DEFAULT 'DRAFT',
  "requiresEmployeeSignature" BOOLEAN NOT NULL DEFAULT false,
  "createdById" TEXT,
  "publishedById" TEXT,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_form_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "document_form_submissions" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "templateId" TEXT NOT NULL,
  "employeeId" TEXT,
  "submittedById" TEXT NOT NULL,
  "answers" JSONB NOT NULL,
  "status" "FormSubmissionStatus" NOT NULL DEFAULT 'DRAFT',
  "fileUrl" TEXT,
  "signatureValue" TEXT,
  "signedAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_form_submissions_pkey" PRIMARY KEY ("id")
);

UPDATE "documents" AS d
SET "companyId" = candidate."companyId"
FROM (
  SELECT
    d2."id",
    MIN(candidates."companyId") AS "companyId",
    COUNT(DISTINCT candidates."companyId") AS company_count
  FROM "documents" AS d2
  JOIN LATERAL (
    SELECT e."companyId"
    FROM "employees" AS e
    WHERE e."id" = d2."employeeId"
    UNION
    SELECT uploader."companyId"
    FROM "employees" AS uploader
    WHERE uploader."id" = d2."uploadedById"
  ) AS candidates ON TRUE
  GROUP BY d2."id"
) AS candidate
WHERE d."id" = candidate."id"
  AND candidate.company_count = 1;

UPDATE "generated_letters" AS gl
SET "companyId" = e."companyId"
FROM "employees" AS e
WHERE e."id" = gl."employeeId"
  AND gl."companyId" IS NULL;

UPDATE "policy_documents" AS pd
SET "companyId" = e."companyId"
FROM "employees" AS e
WHERE e."id" = pd."createdById"
  AND pd."companyId" IS NULL;

UPDATE "policy_acknowledgements" AS pa
SET "companyId" = pd."companyId"
FROM "policy_documents" AS pd
WHERE pd."id" = pa."policyId"
  AND pa."companyId" IS NULL;

UPDATE "document_share_links" AS dsl
SET "companyId" = d."companyId"
FROM "documents" AS d
WHERE d."id" = dsl."documentId"
  AND dsl."companyId" IS NULL;

UPDATE "letter_templates" AS lt
SET "companyId" = candidate."companyId"
FROM (
  SELECT
    template_candidates."id",
    MIN(template_candidates."companyId") AS "companyId",
    COUNT(DISTINCT template_candidates."companyId") AS company_count
  FROM (
    SELECT lt1."id", e1."companyId"
    FROM "letter_templates" AS lt1
    JOIN "generated_letters" AS gl1 ON gl1."templateId" = lt1."id"
    JOIN "employees" AS e1 ON e1."id" = gl1."employeeId"
    UNION
    SELECT lt2."id", e2."companyId"
    FROM "letter_templates" AS lt2
    JOIN "employee_lifecycle_events" AS ele ON ele."letterTemplateId" = lt2."id"
    JOIN "employees" AS e2 ON e2."id" = ele."employeeId"
  ) AS template_candidates
  GROUP BY template_candidates."id"
) AS candidate
WHERE lt."id" = candidate."id"
  AND candidate.company_count = 1;

DO $$
DECLARE
  company_count INTEGER;
  default_company_id TEXT;
  populated_legacy_rows INTEGER;
  conflicting_documents INTEGER;
  unresolved_documents INTEGER;
  conflicting_letter_templates INTEGER;
  unresolved_letter_templates INTEGER;
  unresolved_generated_letters INTEGER;
  unresolved_policy_documents INTEGER;
  unresolved_policy_acknowledgements INTEGER;
BEGIN
  SELECT COUNT(*), MIN("id")
  INTO company_count, default_company_id
  FROM "companies";

  IF company_count = 0 THEN
    SELECT
      (
        (SELECT COUNT(*) FROM "documents")
        + (SELECT COUNT(*) FROM "document_share_links")
        + (SELECT COUNT(*) FROM "letter_templates")
        + (SELECT COUNT(*) FROM "generated_letters")
        + (SELECT COUNT(*) FROM "policy_documents")
        + (SELECT COUNT(*) FROM "policy_acknowledgements")
      )
    INTO populated_legacy_rows;

    IF populated_legacy_rows > 0 THEN
      RAISE EXCEPTION 'Module 14 tenant migration requires at least one company row when legacy document records already exist.';
    END IF;
  END IF;

  SELECT COUNT(*)
  INTO conflicting_documents
  FROM (
    SELECT d2."id"
    FROM "documents" AS d2
    JOIN LATERAL (
      SELECT e."companyId"
      FROM "employees" AS e
      WHERE e."id" = d2."employeeId"
      UNION
      SELECT uploader."companyId"
      FROM "employees" AS uploader
      WHERE uploader."id" = d2."uploadedById"
    ) AS candidates ON TRUE
    GROUP BY d2."id"
    HAVING COUNT(DISTINCT candidates."companyId") > 1
  ) AS conflicts;

  IF conflicting_documents > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % legacy documents because their owner/uploader references multiple companies.', conflicting_documents;
  END IF;

  SELECT COUNT(*)
  INTO conflicting_letter_templates
  FROM (
    SELECT template_candidates."id"
    FROM (
      SELECT lt1."id", e1."companyId"
      FROM "letter_templates" AS lt1
      JOIN "generated_letters" AS gl1 ON gl1."templateId" = lt1."id"
      JOIN "employees" AS e1 ON e1."id" = gl1."employeeId"
      UNION
      SELECT lt2."id", e2."companyId"
      FROM "letter_templates" AS lt2
      JOIN "employee_lifecycle_events" AS ele ON ele."letterTemplateId" = lt2."id"
      JOIN "employees" AS e2 ON e2."id" = ele."employeeId"
    ) AS template_candidates
    GROUP BY template_candidates."id"
    HAVING COUNT(DISTINCT template_candidates."companyId") > 1
  ) AS conflicts;

  IF conflicting_letter_templates > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % legacy letter templates because they are referenced by multiple companies.', conflicting_letter_templates;
  END IF;

  IF company_count = 1 THEN
    UPDATE "documents"
    SET "companyId" = default_company_id
    WHERE "companyId" IS NULL;

    UPDATE "document_share_links"
    SET "companyId" = default_company_id
    WHERE "companyId" IS NULL;

    UPDATE "letter_templates"
    SET "companyId" = default_company_id
    WHERE "companyId" IS NULL;

    UPDATE "generated_letters"
    SET "companyId" = default_company_id
    WHERE "companyId" IS NULL;

    UPDATE "policy_documents"
    SET "companyId" = default_company_id
    WHERE "companyId" IS NULL;

    UPDATE "policy_acknowledgements"
    SET "companyId" = default_company_id
    WHERE "companyId" IS NULL;
  END IF;

  SELECT COUNT(*) INTO unresolved_documents FROM "documents" WHERE "companyId" IS NULL;
  IF unresolved_documents > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % legacy documents. Populate employeeId/uploadedById or run with a single-company dataset.', unresolved_documents;
  END IF;

  SELECT COUNT(*) INTO unresolved_letter_templates FROM "letter_templates" WHERE "companyId" IS NULL;
  IF unresolved_letter_templates > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % legacy letter templates. Attach them to a company or run with a single-company dataset.', unresolved_letter_templates;
  END IF;

  SELECT COUNT(*) INTO unresolved_generated_letters FROM "generated_letters" WHERE "companyId" IS NULL;
  IF unresolved_generated_letters > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % legacy generated letters.', unresolved_generated_letters;
  END IF;

  SELECT COUNT(*) INTO unresolved_policy_documents FROM "policy_documents" WHERE "companyId" IS NULL;
  IF unresolved_policy_documents > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % legacy policies.', unresolved_policy_documents;
  END IF;

  SELECT COUNT(*) INTO unresolved_policy_acknowledgements FROM "policy_acknowledgements" WHERE "companyId" IS NULL;
  IF unresolved_policy_acknowledgements > 0 THEN
    RAISE EXCEPTION 'Cannot infer companyId for % legacy policy acknowledgements.', unresolved_policy_acknowledgements;
  END IF;
END $$;

ALTER TABLE "documents"
  ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "document_share_links"
  ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "letter_templates"
  ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "generated_letters"
  ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "policy_documents"
  ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "policy_acknowledgements"
  ALTER COLUMN "companyId" SET NOT NULL;

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "document_share_links"
  ADD CONSTRAINT "document_share_links_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "letter_templates"
  ADD CONSTRAINT "letter_templates_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "generated_letters"
  ADD CONSTRAINT "generated_letters_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "policy_documents"
  ADD CONSTRAINT "policy_documents_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "policy_acknowledgements"
  ADD CONSTRAINT "policy_acknowledgements_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "document_form_templates"
  ADD CONSTRAINT "document_form_templates_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_form_templates"
  ADD CONSTRAINT "document_form_templates_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "employees"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_form_templates"
  ADD CONSTRAINT "document_form_templates_publishedById_fkey"
  FOREIGN KEY ("publishedById") REFERENCES "employees"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "document_form_submissions"
  ADD CONSTRAINT "document_form_submissions_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_form_submissions"
  ADD CONSTRAINT "document_form_submissions_templateId_fkey"
  FOREIGN KEY ("templateId") REFERENCES "document_form_templates"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_form_submissions"
  ADD CONSTRAINT "document_form_submissions_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_form_submissions"
  ADD CONSTRAINT "document_form_submissions_submittedById_fkey"
  FOREIGN KEY ("submittedById") REFERENCES "employees"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_form_submissions"
  ADD CONSTRAINT "document_form_submissions_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "employees"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

DROP INDEX IF EXISTS "policy_documents_policyCode_version_key";
CREATE UNIQUE INDEX "policy_documents_companyId_policyCode_version_key"
  ON "policy_documents"("companyId", "policyCode", "version");

CREATE INDEX IF NOT EXISTS "documents_companyId_idx" ON "documents"("companyId");
CREATE INDEX IF NOT EXISTS "documents_companyId_employeeId_idx" ON "documents"("companyId", "employeeId");
CREATE INDEX IF NOT EXISTS "documents_companyId_category_idx" ON "documents"("companyId", "category");

CREATE INDEX IF NOT EXISTS "document_share_links_companyId_idx" ON "document_share_links"("companyId");

CREATE INDEX IF NOT EXISTS "letter_templates_companyId_idx" ON "letter_templates"("companyId");
CREATE INDEX IF NOT EXISTS "letter_templates_companyId_letterType_idx" ON "letter_templates"("companyId", "letterType");
CREATE INDEX IF NOT EXISTS "letter_templates_companyId_isActive_idx" ON "letter_templates"("companyId", "isActive");

CREATE INDEX IF NOT EXISTS "generated_letters_companyId_idx" ON "generated_letters"("companyId");
CREATE INDEX IF NOT EXISTS "generated_letters_companyId_employeeId_idx" ON "generated_letters"("companyId", "employeeId");
CREATE INDEX IF NOT EXISTS "generated_letters_companyId_letterType_idx" ON "generated_letters"("companyId", "letterType");

CREATE INDEX IF NOT EXISTS "document_form_templates_companyId_idx" ON "document_form_templates"("companyId");
CREATE INDEX IF NOT EXISTS "document_form_templates_companyId_status_idx" ON "document_form_templates"("companyId", "status");
CREATE INDEX IF NOT EXISTS "document_form_templates_createdById_idx" ON "document_form_templates"("createdById");
CREATE INDEX IF NOT EXISTS "document_form_templates_publishedById_idx" ON "document_form_templates"("publishedById");

CREATE INDEX IF NOT EXISTS "document_form_submissions_companyId_idx" ON "document_form_submissions"("companyId");
CREATE INDEX IF NOT EXISTS "document_form_submissions_companyId_templateId_idx" ON "document_form_submissions"("companyId", "templateId");
CREATE INDEX IF NOT EXISTS "document_form_submissions_companyId_employeeId_idx" ON "document_form_submissions"("companyId", "employeeId");
CREATE INDEX IF NOT EXISTS "document_form_submissions_companyId_status_idx" ON "document_form_submissions"("companyId", "status");
CREATE INDEX IF NOT EXISTS "document_form_submissions_submittedById_idx" ON "document_form_submissions"("submittedById");
CREATE INDEX IF NOT EXISTS "document_form_submissions_reviewedById_idx" ON "document_form_submissions"("reviewedById");

CREATE INDEX IF NOT EXISTS "policy_documents_companyId_idx" ON "policy_documents"("companyId");
CREATE INDEX IF NOT EXISTS "policy_documents_companyId_policyCode_idx" ON "policy_documents"("companyId", "policyCode");
CREATE INDEX IF NOT EXISTS "policy_documents_companyId_status_idx" ON "policy_documents"("companyId", "status");

CREATE INDEX IF NOT EXISTS "policy_acknowledgements_companyId_idx" ON "policy_acknowledgements"("companyId");
CREATE INDEX IF NOT EXISTS "policy_acknowledgements_companyId_employeeId_idx" ON "policy_acknowledgements"("companyId", "employeeId");

UPDATE "policy_documents" AS pd
SET
  "status" = 'ARCHIVED',
  "retiredAt" = COALESCE(pd."retiredAt", CURRENT_TIMESTAMP)
FROM (
  SELECT
    "companyId",
    "policyCode",
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "companyId", "policyCode"
      ORDER BY "version" DESC, COALESCE("publishedAt", "updatedAt", "createdAt") DESC
    ) AS row_number
  FROM "policy_documents"
  WHERE "status" = 'PUBLISHED'
) AS ranked
WHERE pd."id" = ranked."id"
  AND ranked.row_number > 1;
