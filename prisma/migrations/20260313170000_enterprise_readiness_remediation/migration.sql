-- Enterprise-readiness remediation migration
-- 1) deterministically resolve duplicate user identities / role identifiers / webhook endpoints
-- 2) enforce database-level uniqueness for tenant-scoped identity records

WITH ranked_user_emails AS (
  SELECT
    id,
    email,
    "companyId",
    ROW_NUMBER() OVER (
      PARTITION BY "companyId", LOWER(email)
      ORDER BY "createdAt", id
    ) AS rn
  FROM "users"
  WHERE "companyId" IS NOT NULL
    AND email IS NOT NULL
)
UPDATE "users" AS u
SET
  email = CASE
    WHEN POSITION('@' IN rue.email) > 1 THEN CONCAT(
      split_part(rue.email, '@', 1),
      '+dedupe-',
      LEFT(rue.id, 8),
      '@',
      split_part(rue.email, '@', 2)
    )
    ELSE CONCAT(rue.email, '+dedupe-', LEFT(rue.id, 8))
  END,
  "isActive" = FALSE,
  "isVerified" = FALSE,
  "updatedAt" = NOW()
FROM ranked_user_emails AS rue
WHERE u.id = rue.id
  AND rue.rn > 1;

WITH ranked_user_external_ids AS (
  SELECT
    id,
    "scimExternalId",
    "companyId",
    ROW_NUMBER() OVER (
      PARTITION BY "companyId", "scimExternalId"
      ORDER BY "createdAt", id
    ) AS rn
  FROM "users"
  WHERE "companyId" IS NOT NULL
    AND "scimExternalId" IS NOT NULL
)
UPDATE "users" AS u
SET
  "scimExternalId" = NULL,
  "updatedAt" = NOW()
FROM ranked_user_external_ids AS rux
WHERE u.id = rux.id
  AND rux.rn > 1;

WITH ranked_role_codes AS (
  SELECT
    id,
    code,
    "companyId",
    ROW_NUMBER() OVER (
      PARTITION BY "companyId", code
      ORDER BY "createdAt", id
    ) AS rn
  FROM "roles"
  WHERE "companyId" IS NOT NULL
)
UPDATE "roles" AS r
SET
  code = CONCAT(rrc.code, '_DEDUPE_', LEFT(rrc.id, 8)),
  "isActive" = FALSE,
  "updatedAt" = NOW()
FROM ranked_role_codes AS rrc
WHERE r.id = rrc.id
  AND rrc.rn > 1;

WITH ranked_role_names AS (
  SELECT
    id,
    name,
    "companyId",
    ROW_NUMBER() OVER (
      PARTITION BY "companyId", name
      ORDER BY "createdAt", id
    ) AS rn
  FROM "roles"
  WHERE "companyId" IS NOT NULL
)
UPDATE "roles" AS r
SET
  name = CONCAT(rrn.name, ' (dedupe ', LEFT(rrn.id, 8), ')'),
  "isActive" = FALSE,
  "updatedAt" = NOW()
FROM ranked_role_names AS rrn
WHERE r.id = rrn.id
  AND rrn.rn > 1;

WITH ranked_webhooks AS (
  SELECT
    id,
    url,
    "companyId",
    ROW_NUMBER() OVER (
      PARTITION BY "companyId", url
      ORDER BY "createdAt", id
    ) AS rn
  FROM "webhook_endpoints"
)
UPDATE "webhook_endpoints" AS w
SET
  url = CONCAT(rw.url, '#dedupe-', LEFT(rw.id, 8)),
  "isActive" = FALSE,
  "updatedAt" = NOW()
FROM ranked_webhooks AS rw
WHERE w.id = rw.id
  AND rw.rn > 1;

ALTER TABLE "users"
  ADD CONSTRAINT "users_companyId_email_key" UNIQUE ("companyId", email);

ALTER TABLE "users"
  ADD CONSTRAINT "users_companyId_scimExternalId_key" UNIQUE ("companyId", "scimExternalId");

ALTER TABLE "roles"
  ADD CONSTRAINT "roles_companyId_code_key" UNIQUE ("companyId", code);

ALTER TABLE "roles"
  ADD CONSTRAINT "roles_companyId_name_key" UNIQUE ("companyId", name);

ALTER TABLE "webhook_endpoints"
  ADD CONSTRAINT "webhook_endpoints_companyId_url_key" UNIQUE ("companyId", url);
