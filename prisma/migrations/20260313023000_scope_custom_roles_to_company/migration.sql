ALTER TABLE "roles"
ADD COLUMN "companyId" TEXT;

ALTER TABLE "roles"
ADD CONSTRAINT "roles_company_id_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;

CREATE INDEX "roles_company_id_idx" ON "roles"("companyId");

WITH role_company_candidates AS (
  SELECT
    u."roleId" AS role_id,
    MIN(e."companyId") AS company_id,
    COUNT(DISTINCT e."companyId") AS company_count
  FROM "users" u
  INNER JOIN "employees" e
    ON e."userId" = u."id"
  WHERE e."companyId" IS NOT NULL
  GROUP BY u."roleId"
)
UPDATE "roles" r
SET "companyId" = c.company_id
FROM role_company_candidates c
WHERE r."id" = c.role_id
  AND r."isSystem" = false
  AND c.company_count = 1;

DO $$
BEGIN
  IF EXISTS (
    WITH scoped_role_usage AS (
      SELECT
        u."roleId" AS role_id,
        COUNT(DISTINCT e."companyId") AS company_count
      FROM "users" u
      INNER JOIN "employees" e
        ON e."userId" = u."id"
      WHERE u."roleId" IS NOT NULL
        AND e."companyId" IS NOT NULL
      GROUP BY u."roleId"
    )
    SELECT 1
    FROM "roles" r
    INNER JOIN scoped_role_usage s
      ON s.role_id = r."id"
    WHERE r."isSystem" = false
      AND (s.company_count > 1 OR r."companyId" IS NULL)
  ) THEN
    RAISE EXCEPTION
      'Cannot scope custom roles automatically because some non-system roles are assigned across multiple companies or still have no tenant scope';
  END IF;
END $$;

DROP INDEX IF EXISTS "roles_name_key";
DROP INDEX IF EXISTS "roles_code_key";

ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "roles_tenant_read" ON "roles";
DROP POLICY IF EXISTS "roles_tenant_insert" ON "roles";
DROP POLICY IF EXISTS "roles_tenant_update" ON "roles";
DROP POLICY IF EXISTS "roles_tenant_delete" ON "roles";

CREATE POLICY "roles_tenant_read" ON "roles"
  FOR SELECT
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND (
        "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
        OR ("companyId" IS NULL AND "isSystem" = true)
      )
    )
  );

CREATE POLICY "roles_tenant_insert" ON "roles"
  FOR INSERT
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
      AND "isSystem" = false
    )
  );

CREATE POLICY "roles_tenant_update" ON "roles"
  FOR UPDATE
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
      AND "isSystem" = false
    )
  )
  WITH CHECK (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
      AND "isSystem" = false
    )
  );

CREATE POLICY "roles_tenant_delete" ON "roles"
  FOR DELETE
  USING (
    current_setting('app.tenant_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
      AND "companyId" = NULLIF(current_setting('app.current_company_id', true), '')
      AND "isSystem" = false
    )
  );

CREATE UNIQUE INDEX "roles_global_name_key"
  ON "roles"("name")
  WHERE "companyId" IS NULL;

CREATE UNIQUE INDEX "roles_global_code_key"
  ON "roles"("code")
  WHERE "companyId" IS NULL;

CREATE UNIQUE INDEX "roles_company_name_key"
  ON "roles"("companyId", "name")
  WHERE "companyId" IS NOT NULL;

CREATE UNIQUE INDEX "roles_company_code_key"
  ON "roles"("companyId", "code")
  WHERE "companyId" IS NOT NULL;
