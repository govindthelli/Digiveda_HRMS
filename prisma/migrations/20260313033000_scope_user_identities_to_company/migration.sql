ALTER TABLE "users"
ADD COLUMN "companyId" TEXT;

UPDATE "users"
SET "email" = LOWER(BTRIM("email"))
WHERE "email" IS NOT NULL;

UPDATE "users" AS "u"
SET "companyId" = "e"."companyId"
FROM "employees" AS "e"
WHERE "e"."userId" = "u"."id";

UPDATE "users" AS "u"
SET "companyId" = "r"."companyId"
FROM "roles" AS "r"
WHERE "u"."companyId" IS NULL
  AND "u"."roleId" = "r"."id"
  AND "r"."companyId" IS NOT NULL;

ALTER TABLE "users"
ADD CONSTRAINT "users_company_id_fkey"
FOREIGN KEY ("companyId") REFERENCES "companies"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

CREATE INDEX "users_companyId_idx" ON "users"("companyId");

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT "companyId", "email", COUNT(*) AS duplicate_count
      FROM "users"
      WHERE "companyId" IS NOT NULL
      GROUP BY "companyId", "email"
      HAVING COUNT(*) > 1
    ) AS tenant_duplicates
  ) THEN
    RAISE EXCEPTION
      'Cannot scope user identities because duplicate tenant-scoped emails exist after normalization';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT "email", COUNT(*) AS duplicate_count
      FROM "users"
      WHERE "companyId" IS NULL
      GROUP BY "email"
      HAVING COUNT(*) > 1
    ) AS global_duplicates
  ) THEN
    RAISE EXCEPTION
      'Cannot scope user identities because duplicate global emails exist after normalization';
  END IF;
END $$;

ALTER TABLE "users"
DROP CONSTRAINT IF EXISTS "users_email_key";

CREATE UNIQUE INDEX "users_global_email_unique_idx"
ON "users" ("email")
WHERE "companyId" IS NULL;

CREATE UNIQUE INDEX "users_company_id_email_unique_idx"
ON "users" ("companyId", "email")
WHERE "companyId" IS NOT NULL;

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_isolation_users" ON "users";

CREATE POLICY "tenant_isolation_users" ON "users"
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

CREATE OR REPLACE FUNCTION sync_user_company_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  affected_user_ids TEXT[] := ARRAY[]::TEXT[];
  affected_user_id TEXT;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW."userId" IS NOT NULL THEN
    affected_user_ids := array_append(affected_user_ids, NEW."userId");
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."userId" IS NOT NULL THEN
    affected_user_ids := array_append(affected_user_ids, OLD."userId");
  END IF;

  FOREACH affected_user_id IN ARRAY affected_user_ids LOOP
    UPDATE "users" AS "u"
    SET "companyId" = COALESCE(
      (
        SELECT "e"."companyId"
        FROM "employees" AS "e"
        WHERE "e"."userId" = affected_user_id
        ORDER BY "e"."createdAt" ASC
        LIMIT 1
      ),
      (
        SELECT "r"."companyId"
        FROM "roles" AS "r"
        WHERE "r"."id" = "u"."roleId"
        LIMIT 1
      )
    )
    WHERE "u"."id" = affected_user_id;
  END LOOP;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS "employees_sync_user_company_scope_write" ON "employees";
DROP TRIGGER IF EXISTS "employees_sync_user_company_scope_delete" ON "employees";

CREATE TRIGGER "employees_sync_user_company_scope_write"
AFTER INSERT OR UPDATE OF "companyId", "userId"
ON "employees"
FOR EACH ROW
EXECUTE FUNCTION sync_user_company_scope();

CREATE TRIGGER "employees_sync_user_company_scope_delete"
AFTER DELETE
ON "employees"
FOR EACH ROW
EXECUTE FUNCTION sync_user_company_scope();
