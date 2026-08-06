ALTER TABLE "users"
ADD COLUMN "scimExternalId" TEXT;

CREATE INDEX "users_scimExternalId_idx" ON "users"("scimExternalId");

CREATE UNIQUE INDEX "users_company_scim_external_id_unique_idx"
ON "users" ("companyId", "scimExternalId")
WHERE "companyId" IS NOT NULL
  AND "scimExternalId" IS NOT NULL;

CREATE UNIQUE INDEX "users_global_scim_external_id_unique_idx"
ON "users" ("scimExternalId")
WHERE "companyId" IS NULL
  AND "scimExternalId" IS NOT NULL;
